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

const userSchema = new mongoose.Schema({
    username: { type: String, required: true, unique: true },
    password: { type: String, required: true }
});
const User = mongoose.model('User', userSchema);

const messageSchema = new mongoose.Schema({
    sender: String,
    receiver: String, 
    text: String,
    timestamp: { type: Date, default: Date.now }
});
const Message = mongoose.model('Message', messageSchema);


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
    } catch (error) { res.status(500).json({ message: "Σφάλμα διακομιστή." }); }
});

app.post('/api/login', async (req, res) => {
    try {
        const { username, password } = req.body;
        const user = await User.findOne({ username });
        if (!user) return res.status(400).json({ message: "Λάθος όνομα χρήστη ή κωδικός." });
        const isMatch = await bcrypt.compare(password, user.password);
        if (!isMatch) return res.status(400).json({ message: "Λάθος όνομα χρήστη ή κωδικός." });
        res.status(200).json({ message: "Επιτυχής σύνδεση!", username: user.username });
    } catch (error) { res.status(500).json({ message: "Σφάλμα διακομιστή." }); }
});

app.get('/', (req, res) => { res.sendFile(__dirname + '/index.html'); });

// --- SOCKET.IO ---
io.on('connection', (socket) => {
    
    socket.on('user_connected', async (username) => {
        socket.join(username); 
        const allUsers = await User.find({}, 'username');
        const contacts = allUsers.map(u => u.username).filter(name => name !== username); 
        socket.emit('load_contacts', contacts);
    });

    socket.on('fetch_private_chat', async (data) => {
        const { me, other } = data;
        const history = await Message.find({
            $or: [
                { sender: me, receiver: other }, 
                { sender: other, receiver: me }  
            ]
        }).sort({ timestamp: 1 }).limit(50);
        socket.emit('load_history', history);
    });

    socket.on('private_message', async (data) => {
        const newMessage = new Message({ sender: data.sender, receiver: data.receiver, text: data.text });
        await newMessage.save();
        io.to(data.receiver).emit('receive_private_message', data);
        socket.emit('receive_private_message', data); 
    });


    // --- ΝΕΑ ΛΕΙΤΟΥΡΓΙΑ: Βοηθός Σύνταξης (Draft Assistant) ---
    // Αυτή η φράση αναγκάζει το AI να δίνει μόνο το αποτέλεσμα, χωρίς "γεια σου" ή "ορίστε το κείμενο"
    const strictPrompt = "Απάντησε ΑΥΣΤΗΡΑ ΚΑΙ ΜΟΝΟ με το τελικό κείμενο, χωρίς καμία απολύτως εισαγωγή, σχόλιο ή επεξήγηση.";

    socket.on('draft_assistant', async (data) => {
        try {
            let prompt = "";
            if (data.type === 'spellcheck') {
                prompt = `Διόρθωσε όλα τα ορθογραφικά, τονικά και συντακτικά λάθη στο παρακάτω κείμενο, κρατώντας το ίδιο νόημα. ${strictPrompt} Κείμενο: "${data.text}"`;
            } else if (data.type === 'formal') {
                prompt = `Μετάτρεψε το παρακάτω κείμενο σε αυστηρά επίσημο, επαγγελματικό και ευγενικό ύφος. ${strictPrompt} Κείμενο: "${data.text}"`;
            } else if (data.type === 'friendly') {
                prompt = `Μετάτρεψε το παρακάτω κείμενο σε πολύ φιλικό, χαλαρό και ίσως λίγο αστείο ύφος (μπορείς να προσθέσεις 1-2 emoji). ${strictPrompt} Κείμενο: "${data.text}"`;
            }

            const completion = await groq.chat.completions.create({ messages: [{ role: "user", content: prompt }], model: "llama-3.3-70b-versatile", temperature: 0.7 });
            socket.emit('draft_response', { suggestedText: completion.choices[0].message.content.trim(), type: data.type });
        } catch (error) { console.error(error); }
    });


    // --- ΠΑΛΙΑ ΕΡΓΑΛΕΙΑ AI (Απλοποίηση/Bullets) ---
    socket.on('simplify_request', async (textToSimplify) => {
        try {
            const prompt = `Απλοποίησε το παρακάτω κείμενο για ένα άτομο με δυσλεξία. Κάνε το πιο ευανάγνωστο. Στο τέλος, δώσε μου 2-3 λέξεις κλειδιά σε μορφή λίστας (π.χ. "* λέξη"). Κείμενο: "${textToSimplify}"`;
            const completion = await groq.chat.completions.create({ messages: [{ role: "user", content: prompt }], model: "llama-3.3-70b-versatile" });
            socket.emit('ai_response', { text: completion.choices[0].message.content, type: "Απλοποιημένο Κείμενο" });
        } catch (error) { console.error(error); }
    });

    socket.on('bullet_request', async (textToBullet) => {
        try {
            const prompt = `Μετάτρεψε το παρακάτω κείμενο σε λίστα με bullet points (κουκκίδες) χρησιμοποιώντας πολύ απλό λεξιλόγιο, ιδανικό για άτομα με δυσλεξία. Στο τέλος, δώσε μου 2-3 λέξεις κλειδιά σε μορφή λίστας (π.χ. "* λέξη"). Κείμενο: "${textToBullet}"`;
            const completion = await groq.chat.completions.create({ messages: [{ role: "user", content: prompt }], model: "llama-3.3-70b-versatile" });
            socket.emit('ai_response', { text: completion.choices[0].message.content, type: "Κύρια Σημεία (Bullets)" });
        } catch (error) { console.error(error); }
    });
});

server.listen(3000, () => {
    console.log('==================================================');
    console.log('🚀 Ο Server (Με Draft Assistant) τρέχει!');
    console.log('🌐 Άνοιξε: http://localhost:3000');
    console.log('==================================================');
});