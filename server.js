const express = require('express');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use(express.static(path.join(__dirname, 'public')));

app.get('/health', (req, res) => {
    res.json({ status: 'VolunteerConnect is running' });
});

app.listen(PORT, () => {
    console.log(`VolunteerConnect running on port ${PORT}`);
});