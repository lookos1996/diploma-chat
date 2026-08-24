require('dotenv').config();
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const Groq = require('groq-sdk');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs'); 

const app = express();
const server = http.createServer(app);
const io = new Server(server);

// Αρχικοποίηση του GROQ API (Llama 3)
const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });

app.use(express.json()); 

// ==========================================
// 1. ΣΥΝΔΕΣΗ ΜΕ ΤΗ ΒΑΣΗ ΔΕΔΟΜΕΝΩΝ (MongoDB)
// ==========================================
mongoose.connect(process.env.MONGO_URI)
    .then(() => console.log('✅ Επιτυχής σύνδεση στη MongoDB!'))
    .catch(err => console.error('❌ Πρόβλημα με τη MongoDB:', err));

// ==========================================
// 2. ΣΧΗΜΑΤΑ ΒΑΣΗΣ ΔΕΔΟΜΕΝΩΝ (SCHEMAS)
// ==========================================

// Schema Χρηστών & Επισκεπτών
const userSchema = new mongoose.Schema({
    username: { type: String, required: true, unique: true },
    password: { type: String, required: true },
    lives: { type: Number, default: 3 },
    highScore: { type: Number, default: 0 } 
});
const User = mongoose.model('User', userSchema);

// Schema Μηνυμάτων Chat
const messageSchema = new mongoose.Schema({
    sender: String,
    receiver: String, 
    text: String,
    timestamp: { type: Date, default: Date.now }
});
const Message = mongoose.model('Message', messageSchema);

// Υπο-σχήμα για την καταγραφή των εργαλείων (Analytics)
const statsSchema = {
    simplify: { type: Number, default: 0 },
    bullets: { type: Number, default: 0 },
    font: { type: Number, default: 0 },
    theme: { type: Number, default: 0 },
    bimodal: { type: Number, default: 0 },
    ruler: { type: Number, default: 0 },
    friendly: { type: Number, default: 0 },
    spellcheck: { type: Number, default: 0 },
    formal: { type: Number, default: 0 },
    mic: { type: Number, default: 0 },
    highlight: { type: Number, default: 0 }
};

// Schema για το τελικό Ερωτηματολόγιο και τα δεδομένα του Πειράματος
const testResultSchema = new mongoose.Schema({
    username: String,
    gender: { type: String, default: "Ν/Α" },
    age: { type: String, default: "Ν/Α" },
    education: { type: String, default: "Ν/Α" },
    
    // Απαντήσεις από το ερωτηματολόγιο (Κλίμακα 1-5)
    q1_visual: Number, 
    q2_ruler: Number, 
    q3_stress: Number, 
    q4_bullets: Number, 
    q5_bimodal: Number, 
    q6_mic: Number, 
    q7_formal: Number,
    
    // Βαθμολογία Δυσκολίας (1-5) ανά σενάριο (ΝΕΟ)
    diff_easy1: Number,
    diff_easy2: Number,
    diff_hard1: Number,
    diff_hard2: Number,
    diff_med1: Number,
    diff_med2: Number,
    
    // Αποθήκευση στατιστικών (πόσες φορές πατήθηκε τι) ξεχωριστά για ΚΑΘΕ σενάριο!
    stats_easy1: statsSchema,
    stats_easy2: statsSchema,
    stats_hard1: statsSchema,
    stats_hard2: statsSchema,
    stats_med1: statsSchema,
    stats_med2: statsSchema,
    
    timestamp: { type: Date, default: Date.now }
});
const TestResult = mongoose.model('TestResult', testResultSchema);

// ==========================================
// 3. API ROUTES (Λειτουργίες HTTP)
// ==========================================

// Εγγραφή Χρήστη
app.post('/api/register', async (req, res) => {
    try {
        const { username, password } = req.body;
        const existingUser = await User.findOne({ username });
        if (existingUser) {
            return res.status(400).json({ message: "Το όνομα χρήστη υπάρχει ήδη!" });
        }
        const hashedPassword = await bcrypt.hash(password, 10);
        const newUser = new User({ username, password: hashedPassword });
        await newUser.save();
        res.status(201).json({ message: "Η εγγραφή ήταν επιτυχής!" });
    } catch (error) { 
        res.status(500).json({ message: "Σφάλμα διακομιστή." }); 
    }
});

// Σύνδεση Χρήστη
app.post('/api/login', async (req, res) => {
    try {
        const { username, password } = req.body;
        const user = await User.findOne({ username });
        if (!user) {
            return res.status(400).json({ message: "Λάθος όνομα χρήστη ή κωδικός." });
        }
        const isMatch = await bcrypt.compare(password, user.password);
        if (!isMatch) {
            return res.status(400).json({ message: "Λάθος όνομα χρήστη ή κωδικός." });
        }
        res.status(200).json({ message: "Επιτυχής σύνδεση!", username: user.username, lives: user.lives });
    } catch (error) { 
        res.status(500).json({ message: "Σφάλμα διακομιστή." }); 
    }
});

// Σύνδεση Guest (Επισκέπτη Πειράματος)
app.post('/api/guest-login', async (req, res) => {
    try {
        const guestCount = await User.countDocuments({ username: /^Guest_/ });
        const guestName = `Guest_${guestCount + 1}`;
        const hashedPassword = await bcrypt.hash(Math.random().toString(36), 10);
        
        const newGuest = new User({ username: guestName, password: hashedPassword });
        await newGuest.save();
        
        res.status(200).json({ message: "Επιτυχής είσοδος επισκέπτη!", username: guestName, lives: 3 });
    } catch (error) { 
        res.status(500).json({ message: "Σφάλμα κατά τη δημιουργία επισκέπτη." }); 
    }
});

// Αποθήκευση Δεδομένων Πειράματος & Ερωτηματολογίου
app.post('/api/submit-test', async (req, res) => {
    try {
        const { username, gender, age, education, q1_visual, q2_ruler, q3_stress, q4_bullets, q5_bimodal, q6_mic, q7_formal, scenarioDifficulties, stats } = req.body;
        
        const getStats = (scenario) => stats && stats[scenario] ? stats[scenario] : {};

        const newResult = new TestResult({
            username: username || "Ανώνυμος", 
            gender: gender || "Ν/Α", 
            age: age || "Ν/Α", 
            education: education || "Ν/Α",
            q1_visual, 
            q2_ruler, 
            q3_stress, 
            q4_bullets, 
            q5_bimodal, 
            q6_mic, 
            q7_formal,
            
            // Αποθήκευση της δυσκολίας που επέλεξε ο χρήστης για το κάθε σενάριο
            diff_easy1: scenarioDifficulties?.easy1,
            diff_easy2: scenarioDifficulties?.easy2,
            diff_hard1: scenarioDifficulties?.hard1,
            diff_hard2: scenarioDifficulties?.hard2,
            diff_med1:  scenarioDifficulties?.med1,
            diff_med2:  scenarioDifficulties?.med2,
            
            stats_easy1: getStats('easy1'),
            stats_easy2: getStats('easy2'),
            stats_hard1: getStats('hard1'),
            stats_hard2: getStats('hard2'),
            stats_med1:  getStats('med1'),
            stats_med2:  getStats('med2'),
        });

        await newResult.save();
        res.status(200).json({ message: "Επιτυχής αποθήκευση!" });
    } catch (error) { 
        console.error("Σφάλμα κατά την αποθήκευση:", error);
        res.status(500).json({ message: "Σφάλμα κατά την αποθήκευση." }); 
    }
});

// Εξαγωγή σε μορφή CSV (Excel)
app.get('/api/export-results', async (req, res) => {
    try {
        const results = await TestResult.find({});
        const tools = ['simplify', 'bullets', 'font', 'theme', 'bimodal', 'ruler', 'friendly', 'spellcheck', 'formal', 'mic', 'highlight'];
        const scenarios = ['easy1', 'easy2', 'hard1', 'hard2', 'med1', 'med2'];
        
        let csvContent = 'Ημερομηνία,Όνομα Χρήστη,Φύλο,Ηλικία,Επίπεδο Σπουδών,Q1-Χρώματα/Γραμματοσειρά,Q2-Χάρακας,Q3-Άγχος/Overload,Q4-Bullets,Q5-Ανάγνωση Κειμένου,Q6-Μικρόφωνο/Άγχος,Q7-Επίσημο Ύφος/Σιγουριά';
        
        // Δημιουργία των Headers (Επικεφαλίδων) προσθέτοντας τη Δυσκολία του κάθε σεναρίου
        scenarios.forEach(scen => {
            csvContent += `,${scen}_Difficulty`;
            tools.forEach(tool => {
                csvContent += `,${scen}_${tool}`;
            });
        });
        csvContent += '\n';
        
        results.forEach(r => {
            const formattedDate = r.timestamp ? r.timestamp.toISOString() : "Ν/Α";
            
            let row = [
                formattedDate, 
                r.username || "Ανώνυμος", 
                r.gender || "Ν/Α", 
                r.age || "Ν/Α", 
                r.education || "Ν/Α",
                r.q1_visual, 
                r.q2_ruler, 
                r.q3_stress, 
                r.q4_bullets, 
                r.q5_bimodal, 
                r.q6_mic, 
                r.q7_formal
            ].map(val => `"${val !== undefined && val !== null ? val : ''}"`).join(",");
            
            scenarios.forEach(scen => {
                // Προσθήκη της βαθμολογίας δυσκολίας
                row += `,"${r[`diff_${scen}`] || ''}"`;
                
                const scenStats = r[`stats_${scen}`] || {};
                tools.forEach(tool => {
                    row += `,"${scenStats[tool] || 0}"`;
                });
            });
            
            csvContent += row + "\n";
        });

        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename=experiment_results.csv');
        res.send('\uFEFF' + csvContent);
    } catch (error) { 
        console.error("Σφάλμα κατά την εξαγωγή:", error);
        res.status(500).send("Σφάλμα εξαγωγής."); 
    }
});

// Εξυπηρέτηση του index.html
app.get('/', (req, res) => { 
    res.sendFile(__dirname + '/index.html'); 
});

// ==========================================
// 4. SOCKET.IO (Πραγματικός Χρόνος & AI)
// ==========================================

io.on('connection', (socket) => {
    
    // Ενημέρωση του Scoreboard
    const broadcastScoreboard = async () => {
        const topUsers = await User.find({ username: { $not: /^Guest_/i } }, 'username highScore').sort({ highScore: -1 }).limit(5);
        io.emit('update_scoreboard', topUsers);
    };

    // Ενημέρωση των Επαφών
    const broadcastContacts = async () => {
        const allUsers = await User.find({}, 'username');
        const contactNames = allUsers.map(u => u.username).filter(name => !name.toLowerCase().startsWith('guest_'));
        io.emit('load_contacts', contactNames);
    };

    socket.on('user_connected', async (username) => {
        socket.join(username); 
        broadcastScoreboard(); 
        broadcastContacts(); 
    });

    socket.on('fetch_private_chat', async (data) => {
        const { me, other } = data;
        const history = await Message.find({ 
            $or: [ { sender: me, receiver: other }, { sender: other, receiver: me } ] 
        }).sort({ timestamp: 1 }).limit(50);
        socket.emit('load_history', history);
    });

    socket.on('private_message', async (data) => {
        const newMessage = new Message({ sender: data.sender, receiver: data.receiver, text: data.text });
        await newMessage.save();
        io.to(data.receiver).emit('receive_private_message', data);
        socket.emit('receive_private_message', data); 
    });

    // Καταχώρηση σκορ για το Snake Game
    socket.on('submit_score', async (data) => {
        const { username, score } = data;
        const user = await User.findOne({ username });
        if (user && score > user.highScore) { 
            user.highScore = score; 
            await user.save(); 
            broadcastScoreboard(); 
        }
    });
    
    // Διαχείριση των Ζωών
    socket.on('use_life', async (username) => {
        const user = await User.findOne({ username });
        if (user && user.lives > 0) { 
            user.lives -= 1; 
            await user.save(); 
            socket.emit('lives_updated', user.lives); 
            socket.emit('start_game_now'); 
        } else {
            socket.emit('no_lives');
        }
    });

    // Bonus ζωής για σωστή ορθογραφία
    socket.on('check_spelling_reward', async (data) => {
        const { username, text } = data;
        if (text.trim().split(/\s+/).length < 5) return;
        
        try {
            const prompt = `Λειτουργείς ως επιεικής δάσκαλος. Έλεγξε το παρακάτω κείμενο ΜΟΝΟ για ξεκάθαρα ορθογραφικά ή τονικά λάθη. Αγνόησε σημεία στίξης. Αν δεν έχει λάθη: ΣΩΣΤΟ Αν έχει χοντρά λάθη: ΛΑΘΟΣ Κείμενο: "${text}"`;
            const completion = await groq.chat.completions.create({ 
                messages: [{ role: "user", content: prompt }], 
                    model: "openai/gpt-oss-120b", 
                temperature: 0.0 
            });
            if (completion.choices[0].message.content.trim().toUpperCase().includes("ΣΩΣΤΟ")) {
                const user = await User.findOne({ username });
                if (user) { 
                    user.lives += 1; 
                    await user.save(); 
                    socket.emit('reward_won', user.lives); 
                }
            }
        } catch (error) { 
            console.error("Σφάλμα ελέγχου ορθογραφίας:", error); 
        }
    });

    // ==========================================
    // LLM VALIDATION ΓΙΑ ΤΑ ΜΗΝΥΜΑΤΑ ΤΟΥ ΧΡΗΣΤΗ
    // ==========================================
    socket.on('validate_experiment_reply', async (data) => {
        try {
            const prompt = `Είσαι ένας δίκαιος και ισορροπημένος αξιολογητής διαλόγου. 
Το προηγούμενο μήνυμα που έλαβε ο χρήστης ήταν: "${data.botText}"
Ο χρήστης απάντησε: "${data.userText}"

ΣΚΟΠΟΣ: Να ελέγξεις αν ο χρήστης διάβασε και κατανόησε στοιχειωδώς το μήνυμα, χωρίς να απαιτείς τέλεια ή εξειδικευμένη διατύπωση.

ΟΔΗΓΙΕΣ ΓΙΑ PASS (ΕΓΚΡΙΣΗ):
1. Η απάντηση πρέπει να δείχνει ότι ο χρήστης έπιασε το νόημα της συζήτησης. 
2. Αν του ζητείται επιβεβαίωση (π.χ. στα δύσκολα σενάρια "θα το διορθώσετε;"), απαντήσεις όπως "Θα προσπαθήσω να τα βελτιώσω", "Μάλιστα, κατάλαβα", "Θα το φτιάξω" είναι ΑΠΟΛΥΤΩΣ ΣΩΣΤΕΣ (PASS). Δεν χρειάζεται καμία επιστημονική ανάλυση.
3. Αν του ζητείται μια απλή πληροφορία (π.χ. "τι ώρα/μέρα βολεύει;"), αρκεί να δώσει μια σχετική απάντηση (π.χ. "το απόγευμα", "στις 5", "την άλλη εβδομάδα").
4. Αγνοούμε εντελώς ορθογραφικά, γραμματικά και συντακτικά λάθη.

ΟΔΗΓΙΕΣ ΓΙΑ FAIL (ΑΠΟΡΡΙΨΗ):
1. Απόρριψε ένα σκέτο "ΟΚ", "Ναι" ή "Καλά" ΑΝ η ερώτηση απαιτούσε συγκεκριμένη πληροφορία (π.χ. Αν η ερώτηση είναι "Ποια μέρα θέλετε να έρθετε;" και απαντήσει σκέτο "Ναι", είναι FAIL).
2. Απόρριψε κείμενα που είναι απλά χτύπημα στο πληκτρολόγιο (π.χ. "ασδφ", "qwerty", "123").
3. Απόρριψε εντελώς άσχετες απαντήσεις που δεν κολλάνε καθόλου στο θέμα (π.χ. "πεινάω", "τι κάνεις;").

Απάντησε ΑΥΣΤΗΡΑ και ΜΟΝΟ με τη λέξη PASS αν εγκρίνεται, ή με τη λέξη FAIL αν απορρίπτεται.`;

            const completion = await groq.chat.completions.create({ 
                messages: [{ role: "user", content: prompt }], 
                    model: "openai/gpt-oss-120b", 
                temperature: 0.1 
            });
            
            const answer = completion.choices[0].message.content.trim().toUpperCase();
            
            socket.emit('validation_result', { valid: answer.includes("PASS") });
            
        } catch (error) { 
            console.error("Σφάλμα αξιολόγησης AI:", error); 
            socket.emit('validation_result', { valid: true });
        }
    });

    // ==========================================
    // ΛΟΙΠΑ AI ΕΡΓΑΛΕΙΑ (Ορθογραφία, Ύφος, Απλοποίηση)
    // ==========================================
    const strictPrompt = "Απάντησε ΑΥΣΤΗΡΑ ΚΑΙ ΜΟΝΟ με το τελικό κείμενο, χωρίς καμία απολύτως εισαγωγή, σχόλιο ή επεξήγηση.";
    
    socket.on('draft_assistant', async (data) => {
        try {
            let prompt = "";
            if (data.type === 'spellcheck') {
                prompt = `Διόρθωσε όλα τα ορθογραφικά, τονικά και συντακτικά λάθη στο παρακάτω κείμενο, κρατώντας το ίδιο νόημα. ${strictPrompt} Κείμενο: "${data.text}"`;
            } else if (data.type === 'formal') {
                prompt = `Μετάτρεψε το παρακάτω κείμενο σε αυστηρά επίσημο, επαγγελματικό και ευγενικό ύφος. ${strictPrompt} Κείμενο: "${data.text}"`;
            } else if (data.type === 'friendly') {
                prompt = `Μετάτρεψε το παρακάτω κείμενο σε πολύ φιλικό, χαλαρό και ίσως λίγο αστείο ύφος. ${strictPrompt} Κείμενο: "${data.text}"`;
            }
            
            const completion = await groq.chat.completions.create({ 
                messages: [{ role: "user", content: prompt }], 
                    model: "openai/gpt-oss-120b", 
                temperature: 0.7 
            });
            
            socket.emit('draft_response', { 
                suggestedText: completion.choices[0].message.content.trim(), 
                type: data.type 
            });
        } catch (error) { 
            console.error(error); 
        }
    });

    socket.on('simplify_request', async (textToSimplify) => {
        try {
            const prompt = `Απλοποίησε το παρακάτω κείμενο για ένα άτομο με δυσλεξία. Κάνε το πιο ευανάγνωστο. Στο τέλος, δώσε μου 2-3 λέξεις κλειδιά σε μορφή λίστας. Κείμενο: "${textToSimplify}"`;
            
            const completion = await groq.chat.completions.create({ 
                messages: [{ role: "user", content: prompt }], 
                    model: "openai/gpt-oss-120b", 
            });
            
            socket.emit('ai_response', { 
                text: completion.choices[0].message.content, 
                type: "Απλοποιημένο Κείμενο" 
            });
        } catch (error) { 
            console.error(error); 
        }
    });

    socket.on('bullet_request', async (textToBullet) => {
        try {
            const prompt = `Μετάτρεψε το παρακάτω κείμενο σε λίστα με bullet points. Στο τέλος, δώσε μου 2-3 λέξεις κλειδιά σε μορφή λίστας. Κείμενο: "${textToBullet}"`;
            
            const completion = await groq.chat.completions.create({ 
                messages: [{ role: "user", content: prompt }], 
                    model: "openai/gpt-oss-120b", 
            });
            
            socket.emit('ai_response', { 
                text: completion.choices[0].message.content, 
                type: "Bullet point"
            });
        } catch (error) { 
            console.error(error); 
        }
    });
});


// Εκκίνηση Διακομιστή
server.listen(3000, () => {
    console.log('==================================================');
    console.log('🚀 Ο Server (Διαδοχικά Σενάρια, Κατανόηση LLM & Analytics) τρέχει!');
    console.log('==================================================');
});