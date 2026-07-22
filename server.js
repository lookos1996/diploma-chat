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
const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });

app.use(express.json()); 

mongoose.connect(process.env.MONGO_URI)
    .then(() => console.log('✅ Επιτυχής σύνδεση στη MongoDB!'))
    .catch(err => console.error('❌ Πρόβλημα με τη MongoDB:', err));

// Schema Χρηστών
const userSchema = new mongoose.Schema({
    username: { type: String, required: true, unique: true },
    password: { type: String, required: true },
    lives: { type: Number, default: 3 },
    highScore: { type: Number, default: 0 } 
});
const User = mongoose.model('User', userSchema);

// Schema Μηνυμάτων
const messageSchema = new mongoose.Schema({
    sender: String,
    receiver: String, 
    text: String,
    timestamp: { type: Date, default: Date.now }
});
const Message = mongoose.model('Message', messageSchema);

// Schema Ερωτηματολογίου (Με Φύλο, Ηλικία ΚΑΙ Επίπεδο Σπουδών)
const testResultSchema = new mongoose.Schema({
    username: String,
    gender: { type: String, default: "Ν/Α" },
    age: { type: String, default: "Ν/Α" },
    education: { type: String, default: "Ν/Α" },
    q1_visual: Number,
    q2_ruler: Number,
    q3_stress: Number,
    q4_bullets: Number,
    q5_bimodal: Number,
    q6_mic: Number,
    q7_formal: Number,
    timestamp: { type: Date, default: Date.now }
});
const TestResult = mongoose.model('TestResult', testResultSchema);

// --- API ROUTES ---
app.post('/api/register', async (req, res) => {
    try {
        const { username, password } = req.body;
        const existingUser = await User.findOne({ username });
        if (existingUser) return res.status(400).json({ message: "Το όνομα χρήστη υπάρχει ήδη!" });
        const hashedPassword = await bcrypt.hash(password, 10);
        const newUser = new User({ username, password: hashedPassword });
        await newUser.save();
        res.status(201).json({ message: "Η εγγραφή ήταν επιτυχής!" });
    } catch (error) { 
        res.status(500).json({ message: "Σφάλμα διακομιστή." }); 
    }
});

app.post('/api/login', async (req, res) => {
    try {
        const { username, password } = req.body;
        const user = await User.findOne({ username });
        if (!user) return res.status(400).json({ message: "Λάθος όνομα χρήστη ή κωδικός." });
        const isMatch = await bcrypt.compare(password, user.password);
        if (!isMatch) return res.status(400).json({ message: "Λάθος όνομα χρήστη ή κωδικός." });
        res.status(200).json({ message: "Επιτυχής σύνδεση!", username: user.username, lives: user.lives });
    } catch (error) { 
        res.status(500).json({ message: "Σφάλμα διακομιστή." }); 
    }
});

// Είσοδος Επισκέπτη (Guest)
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

// Αποθήκευση Ερωτηματολογίου (Ενημερωμένο)
app.post('/api/submit-test', async (req, res) => {
    try {
        const { username, gender, age, education, q1_visual, q2_ruler, q3_stress, q4_bullets, q5_bimodal, q6_mic, q7_formal } = req.body;
        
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
            q7_formal
        });

        await newResult.save();
        res.status(200).json({ message: "Επιτυχής αποθήκευση!" });
    } catch (error) { 
        console.error("Σφάλμα κατά την αποθήκευση:", error);
        res.status(500).json({ message: "Σφάλμα κατά την αποθήκευση." }); 
    }
});

// Εξαγωγή Excel (CSV) (Ενημερωμένο με την 4η στήλη)
app.get('/api/export-results', async (req, res) => {
    try {
        const results = await TestResult.find({});
        
        // Ορισμός των στηλών (Headers) με προσθήκη "Επίπεδο Σπουδών"
        let csvContent = 'Ημερομηνία,Όνομα Χρήστη,Φύλο,Ηλικία,Επίπεδο Σπουδών,Q1-Χρώματα/Γραμματοσειρά,Q2-Χάρακας,Q3-Άγχος/Overload,Q4-Bullets,Q5-Bimodal Ήχος,Q6-Μικρόφωνο/Άγχος,Q7-Επίσημο Ύφος/Σιγουριά\n';
        
        results.forEach(r => {
            const formattedDate = r.timestamp ? r.timestamp.toISOString() : "Ν/Α";
            const row = [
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
            
            csvContent += row + "\n";
        });

        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename=experiment_results.csv');
        // Προσθήκη UTF-8 BOM (\uFEFF) για σωστή ανάγνωση των Ελληνικών από το Excel
        res.send('\uFEFF' + csvContent);
    } catch (error) { 
        console.error("Σφάλμα κατά την εξαγωγή:", error);
        res.status(500).send("Σφάλμα κατά την εξαγωγή των δεδομένων."); 
    }
});

app.get('/', (req, res) => { res.sendFile(__dirname + '/index.html'); });

// --- SOCKET.IO ---
io.on('connection', (socket) => {
    
    // Ανανέωση των Scoreboards
    const broadcastScoreboard = async () => {
        const topUsers = await User.find({ username: { $not: /^Guest_/i } }, 'username highScore').sort({ highScore: -1 }).limit(5);
        io.emit('update_scoreboard', topUsers);
    };

    // Συνάρτηση που στέλνει τους χρήστες ΚΡΥΒΟΝΤΑΣ τους Guest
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

    socket.on('submit_score', async (data) => {
        const { username, score } = data;
        const user = await User.findOne({ username });
        if (user && score > user.highScore) {
            user.highScore = score;
            await user.save();
            broadcastScoreboard(); 
        }
    });
    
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

    socket.on('check_spelling_reward', async (data) => {
        const { username, text } = data;
        const wordCount = text.trim().split(/\s+/).length;
        if (wordCount < 5) return;
        try {
            const prompt = `Λειτουργείς ως επιεικής δάσκαλος. Έλεγξε το παρακάτω κείμενο ΜΟΝΟ για ξεκάθαρα ορθογραφικά ή τονικά λάθη. ΠΡΕΠΕΙ ΝΑ ΑΓΝΟΗΣΕΙΣ: σημεία στίξης, κεφαλαία/μικρά, emoji, κύρια ονόματα. Αν το κείμενο ΔΕΝ έχει ορθογραφικά λάθη: ΣΩΣΤΟ Αν το κείμενο ΕΧΕΙ χοντρά ορθογραφικά λάθη: ΛΑΘΟΣ Κείμενο: "${text}"`;
            const completion = await groq.chat.completions.create({ messages: [{ role: "user", content: prompt }], model: "llama-3.3-70b-versatile", temperature: 0.0 });
            const answer = completion.choices[0].message.content.trim().toUpperCase();
            if (answer.includes("ΣΩΣΤΟ")) {
                const user = await User.findOne({ username });
                if (user) {
                    user.lives += 1; 
                    await user.save();
                    socket.emit('reward_won', user.lives); 
                }
            }
        } catch (error) { console.error("Σφάλμα ελέγχου ορθογραφίας:", error); }
    });

    const strictPrompt = "Απάντησε ΑΥΣΤΗΡΑ ΚΑΙ ΜΟΝΟ με το τελικό κείμενο, χωρίς καμία απολύτως εισαγωγή, σχόλιο ή επεξήγηση.";
    socket.on('draft_assistant', async (data) => {
        try {
            let prompt = "";
            if (data.type === 'spellcheck') prompt = `Διόρθωσε όλα τα ορθογραφικά, τονικά και συντακτικά λάθη στο παρακάτω κείμενο, κρατώντας το ίδιο νόημα. ${strictPrompt} Κείμενο: "${data.text}"`;
            else if (data.type === 'formal') prompt = `Μετάτρεψε το παρακάτω κείμενο σε αυστηρά επίσημο, επαγγελματικό και ευγενικό ύφος. ${strictPrompt} Κείμενο: "${data.text}"`;
            else if (data.type === 'friendly') prompt = `Μετάτρεψε το παρακάτω κείμενο σε πολύ φιλικό, χαλαρό και ίσως λίγο αστείο ύφος. ${strictPrompt} Κείμενο: "${data.text}"`;
            const completion = await groq.chat.completions.create({ messages: [{ role: "user", content: prompt }], model: "llama-3.3-70b-versatile", temperature: 0.7 });
            socket.emit('draft_response', { suggestedText: completion.choices[0].message.content.trim(), type: data.type });
        } catch (error) { console.error(error); }
    });

    socket.on('simplify_request', async (textToSimplify) => {
        try {
            const prompt = `Απλοποίησε το παρακάτω κείμενο για ένα άτομο με δυσλεξία. Κάνε το πιο ευανάγνωστο. Στο τέλος, δώσε μου 2-3 λέξεις κλειδιά σε μορφή λίστας. Κείμενο: "${textToSimplify}"`;
            const completion = await groq.chat.completions.create({ messages: [{ role: "user", content: prompt }], model: "llama-3.3-70b-versatile" });
            socket.emit('ai_response', { text: completion.choices[0].message.content, type: "Απλοποιημένο Κείμενο" });
        } catch (error) { console.error(error); }
    });

    socket.on('bullet_request', async (textToBullet) => {
        try {
            const prompt = `Μετάτρεψε το παρακάτω κείμενο σε λίστα με bullet points. Στο τέλος, δώσε μου 2-3 λέξεις κλειδιά σε μορφή λίστας. Κείμενο: "${textToBullet}"`;
            const completion = await groq.chat.completions.create({ messages: [{ role: "user", content: prompt }], model: "llama-3.3-70b-versatile" });
            socket.emit('ai_response', { text: completion.choices[0].message.content, type: "Κύρια Σημεία (Bullets)" });
        } catch (error) { console.error(error); }
    });
});

server.listen(3000, () => {
    console.log('==================================================');
    console.log('🚀 Ο Server (Με Πείραμα & Κρυφούς Guests) τρέχει!');
    console.log('==================================================');
});