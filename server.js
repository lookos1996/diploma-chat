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

/// Schema για το τελικό Ερωτηματολόγιο και τα δεδομένα του Πειράματος
const testResultSchema = new mongoose.Schema({
    username: String,
    gender: { type: String, default: "Ν/Α" },
    age: { type: String, default: "Ν/Α" },
    education: { type: String, default: "Ν/Α" },
    learning_difficulties: { type: String, default: "Ν/Α" }, // <--- ΝΕΟ ΠΕΔΙΟ
    // ΝΕΑ ΠΕΔΙΑ: Αξιολόγηση Εργαλείων (0-10)
    tool_ratings: { type: Object, default: {} },

    // Απαντήσεις από το ερωτηματολόγιο (Overload & SUS) - Κλίμακα 1-5
    q_overload_1: Number,
    q_overload_2: Number,
    q_overload_3: Number,
    sus_1: Number, sus_2: Number, sus_3: Number, sus_4: Number, sus_5: Number,
    sus_6: Number, sus_7: Number, sus_8: Number, sus_9: Number, sus_10: Number,
    
    // Βαθμολογία Δυσκολίας (1-5) ανά σενάριο
    diff_easy1: Number, diff_easy2: Number, diff_hard1: Number,
    diff_hard2: Number, diff_med1: Number, diff_med2: Number,
    
    // Στατιστικά χρήσης
    stats_easy1: statsSchema, stats_easy2: statsSchema,
    stats_hard1: statsSchema, stats_hard2: statsSchema,
    stats_med1: statsSchema, stats_med2: statsSchema,
    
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
        // ΠΡΟΣΘΗΚΗ: learning_difficulties στο req.body
        const { username, gender, age, education, learning_difficulties, tool_ratings, surveyAnswers, scenarioDifficulties, stats } = req.body;
        
        const getStats = (scenario) => stats && stats[scenario] ? stats[scenario] : {};

        const newResult = new TestResult({
            username: username || "Ανώνυμος", 
            gender: gender || "Ν/Α", age: age || "Ν/Α", education: education || "Ν/Α",
            learning_difficulties: learning_difficulties || "Ν/Α", // <--- ΝΕΟ ΠΕΔΙΟ
            
            tool_ratings: tool_ratings || {},
            
            // Αποθήκευση δυναμικών απαντήσεων ερωτηματολογίου (Overload & SUS)
            q_overload_1: surveyAnswers.q_overload_1,
            q_overload_2: surveyAnswers.q_overload_2,
            q_overload_3: surveyAnswers.q_overload_3,
            sus_1: surveyAnswers.sus_1, sus_2: surveyAnswers.sus_2, sus_3: surveyAnswers.sus_3, 
            sus_4: surveyAnswers.sus_4, sus_5: surveyAnswers.sus_5, sus_6: surveyAnswers.sus_6, 
            sus_7: surveyAnswers.sus_7, sus_8: surveyAnswers.sus_8, sus_9: surveyAnswers.sus_9, 
            sus_10: surveyAnswers.sus_10,
            
            diff_easy1: scenarioDifficulties?.easy1, diff_easy2: scenarioDifficulties?.easy2,
            diff_hard1: scenarioDifficulties?.hard1, diff_hard2: scenarioDifficulties?.hard2,
            diff_med1:  scenarioDifficulties?.med1,  diff_med2:  scenarioDifficulties?.med2,
            
            stats_easy1: getStats('easy1'), stats_easy2: getStats('easy2'),
            stats_hard1: getStats('hard1'), stats_hard2: getStats('hard2'),
            stats_med1:  getStats('med1'),  stats_med2:  getStats('med2'),
        });

        await newResult.save();
        res.status(200).json({ message: "Επιτυχής αποθήκευση!" });
    } catch (error) { 
        console.error("Σφάλμα:", error);
        res.status(500).json({ message: "Σφάλμα." }); 
    }
});


// Εξαγωγή σε μορφή CSV (Excel)

app.get('/api/export-results', async (req, res) => {
    try {
        const results = await TestResult.find({});
        const tools = ['simplify', 'bullets', 'bimodal', 'theme', 'font', 'ruler', 'highlight', 'mic', 'spellcheck', 'formal_friendly'];
        const statTools = ['simplify', 'bullets', 'bimodal', 'theme', 'font', 'ruler', 'highlight', 'mic', 'spellcheck', 'formal', 'friendly'];
        const scenarios = ['easy1', 'easy2', 'hard1', 'hard2', 'med1', 'med2'];
        
        // Νέα Headers για το Excel
        let csvContent = 'Ημερομηνία,Όνομα Χρήστη,Φύλο,Ηλικία,Επίπεδο Σπουδών,Μαθησιακές Δυσκολίες,Overload_1,Overload_2,Overload_3,SUS_1,SUS_2,SUS_3,SUS_4,SUS_5,SUS_6,SUS_7,SUS_8,SUS_9,SUS_10,Βαθμός_Απλοποίηση,Βαθμός_Bullets,Βαθμός_Bimodal,Βαθμός_Theme,Βαθμός_Font,Βαθμός_Ruler,Βαθμός_Highlight,Βαθμός_Mic,Βαθμός_Spellcheck,Βαθμός_Style';
        
        // Δημιουργία των Headers για τα στατιστικά ανά σενάριο
        scenarios.forEach(scen => {
            csvContent += `,${scen}_Difficulty`;
            statTools.forEach(tool => {
                csvContent += `,${scen}_${tool}`;
            });
        });
        csvContent += '\n';
        
        results.forEach(r => {
            const formattedDate = r.timestamp ? r.timestamp.toISOString() : "Ν/Α";
            const tr = r.tool_ratings || {};
            
            let row = [
                formattedDate, 
                r.username || "Ανώνυμος", 
                r.gender || "Ν/Α", 
                r.age || "Ν/Α", 
                r.education || "Ν/Α",
                r.learning_difficulties || "Ν/Α", // <--- ΝΕΟ ΠΕΔΙΟ ΣΤΟ ΕΞΕΛ
                r.q_overload_1, r.q_overload_2, r.q_overload_3,
                r.sus_1, r.sus_2, r.sus_3, r.sus_4, r.sus_5, r.sus_6, r.sus_7, r.sus_8, r.sus_9, r.sus_10,
                tr.simplify || "", tr.bullets || "", tr.bimodal || "", tr.theme || "", tr.font || "", 
                tr.ruler || "", tr.highlight || "", tr.mic || "", tr.spellcheck || "", tr.formal_friendly || ""
            ].map(val => `"${val !== undefined && val !== null ? val : ''}"`).join(",");
            
            scenarios.forEach(scen => {
                row += `,"${r[`diff_${scen}`] || ''}"`;
                const scenStats = r[`stats_${scen}`] || {};
                statTools.forEach(tool => {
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

// Εξυπηρέτηση του αρχείου βίντεο
app.get('/tutorial.mp4', (req, res) => { 
    res.sendFile(__dirname + '/tutorial.mp4'); 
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
            const prompt = `Ξαναγράψε το παρακάτω κείμενο χρησιμοποιώντας όσο πιο απλά, καθημερινά και κατανοητά λόγια γίνεται, ώστε να είναι απολύτως ξεκάθαρο για ένα άτομο με μαθησιακές δυσκολίες. 
ΟΔΗΓΙΕΣ:
1. Σπάσε τις μεγάλες προτάσεις σε μικρότερες.
2. Αντικατάστησε τους δύσκολους ή τεχνικούς όρους με απλές περιγραφές (π.χ. αντί για "συγχρονισμός", πες "σύνδεση").
3. Στο τέλος, δώσε 2-3 λέξεις-κλειδιά, ξεκινώντας την καθεμία με παύλα (-).
4. ΑΠΑΝΤΗΣΕ ΑΥΣΤΗΡΑ ΚΑΙ ΜΟΝΟ ΜΕ ΤΟ ΝΕΟ ΚΕΙΜΕΝΟ. Απαγορεύεται να γράψεις τίτλους, εισαγωγές ή φράσεις όπως "Απλοποιημένο κείμενο:" ή "Εδώ είναι το κείμενο:".

Κείμενο: "${textToSimplify}"`;
            
            const completion = await groq.chat.completions.create({ 
                messages: [{ role: "user", content: prompt }], 
            model: "openai/gpt-oss-120b", 
                temperature: 0.3 // Μικρότερο temperature για πιο σταθερά αποτελέσματα
            });
            
            socket.emit('ai_response', { 
                text: completion.choices[0].message.content.trim(), 
                type: "Απλοποιημένο Κείμενο" 
            });
        } catch (error) { 
            console.error(error); 
        }
    });

    socket.on('bullet_request', async (textToBullet) => {
        try {
            const prompt = `Μετάτρεψε το παρακάτω κείμενο σε μια περιεκτική λίστα με bullet points. Απάντησε ΑΥΣΤΗΡΑ ΚΑΙ ΜΟΝΟ γράφοντας τα bullet points σε μορφή HTML χρησιμοποιώντας τα tags <ul> και <li>. Μην προσθέσεις κανένα άλλο σχόλιο. Κείμενο: "${textToBullet}"`;
            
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