
require('dotenv').config();

const express = require('express');
const path = require('path');
const bcrypt = require('bcryptjs');
const pool = require('./db');

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Serve frontend files
app.use(express.static(path.join(__dirname, 'public')));

// Application health check
app.get('/health', (req, res) => {
    res.json({
        status: 'VolunteerConnect is running'
    });
});

// PostgreSQL database health check
app.get('/db-health', async (req, res) => {
    try {
        await pool.query('SELECT NOW()');

        res.json({
            status: 'Database connected successfully'
        });
    } catch (error) {
        console.error('Database connection failed:', error);

        res.status(500).json({
            status: 'Database connection failed'
        });
    }
});

// Volunteer and organization registration
app.post('/register', async (req, res) => {
    try {
        const { full_name, email, password, role } = req.body;

        // Validate required fields
        if (!full_name || !email || !password || !role) {
            return res.status(400).json({
                message: 'All fields are required.'
            });
        }

        const name = full_name.trim();
        const normalizedEmail = email.trim().toLowerCase();

        if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
            return res.status(400).json({
                message: 'Please provide a valid name and email.'
            });
        }

        if (password.length < 8) {
            return res.status(400).json({
                message: 'Password must contain at least 8 characters.'
            });
        }

        if (!['volunteer', 'organization'].includes(role)) {
            return res.status(400).json({
                message: 'Role must be volunteer or organization.'
            });
        }

        // Hash password before saving
        const hashedPassword = await bcrypt.hash(password, 10);

        const result = await pool.query(
            `INSERT INTO users (full_name, email, password, role)
             VALUES ($1, $2, $3, $4)
             RETURNING id, full_name, email, role, created_at`,
            [name, normalizedEmail, hashedPassword, role]
        );

        return res.status(201).json({
            message: 'Registration successful!',
            user: result.rows[0]
        });

    } catch (error) {
        if (error.code === '23505') {
            return res.status(409).json({
                message: 'This email is already registered.'
            });
        }

        console.error('Registration error:', error);

        return res.status(500).json({
            message: 'Registration failed. Please try again.'
        });
    }
});

// Start server
if (require.main === module) {
    app.listen(PORT, () => {
        console.log(`VolunteerConnect running on port ${PORT}`);
    });
}

// Export app for Jest testing
module.exports = app;
