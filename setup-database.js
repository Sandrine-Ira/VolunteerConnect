
require('dotenv').config();

const pool = require('./db');

async function setupDatabase() {
    try {
        // Users
        await pool.query(`
            CREATE TABLE IF NOT EXISTS users (
                id SERIAL PRIMARY KEY,
                full_name VARCHAR(150) NOT NULL,
                email VARCHAR(255) UNIQUE NOT NULL,
                password VARCHAR(255) NOT NULL,
                role VARCHAR(20) NOT NULL
                    CHECK (role IN ('volunteer', 'organization')),
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
        `);

        // Volunteering opportunities
        await pool.query(`
            CREATE TABLE IF NOT EXISTS opportunities (
                id SERIAL PRIMARY KEY,
                organization_id INTEGER NOT NULL
                    REFERENCES users(id) ON DELETE CASCADE,
                title VARCHAR(200) NOT NULL,
                description TEXT NOT NULL,
                location VARCHAR(200) NOT NULL,
                category VARCHAR(100) NOT NULL,
                event_date DATE NOT NULL,
                slots INTEGER NOT NULL DEFAULT 1
                    CHECK (slots > 0),
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );
        `);

        // Volunteer applications
        await pool.query(`
            CREATE TABLE IF NOT EXISTS applications (
                id SERIAL PRIMARY KEY,
                opportunity_id INTEGER NOT NULL
                    REFERENCES opportunities(id) ON DELETE CASCADE,
                volunteer_id INTEGER NOT NULL
                    REFERENCES users(id) ON DELETE CASCADE,
                status VARCHAR(20) NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending', 'accepted', 'rejected')),
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                UNIQUE (opportunity_id, volunteer_id)
            );
        `);

        // Indexes for faster searching
        await pool.query(`
            CREATE INDEX IF NOT EXISTS idx_opportunities_organization
            ON opportunities(organization_id);
        `);

        await pool.query(`
            CREATE INDEX IF NOT EXISTS idx_opportunities_category
            ON opportunities(category);
        `);

        await pool.query(`
            CREATE INDEX IF NOT EXISTS idx_applications_volunteer
            ON applications(volunteer_id);
        `);

        await pool.query(`
            CREATE INDEX IF NOT EXISTS idx_applications_opportunity
            ON applications(opportunity_id);
        `);

        console.log('VolunteerConnect database setup completed!');
        console.log('Users, opportunities and applications tables are ready.');
    } catch (error) {
        console.error('Database setup failed:', error.message);
        process.exitCode = 1;
    } finally {
        await pool.end();
    }
}

setupDatabase();
