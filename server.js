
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

// Start the server when running the application directly
if (require.main === module) {
    app.listen(PORT, () => {
        console.log(`VolunteerConnect running on port ${PORT}`);
    });
}

// Export the app for Jest testing
module.exports = app;
