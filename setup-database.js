require('dotenv').config();
const pool = require('./db');

async function setupDatabase() {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        await client.query(`
            CREATE TABLE IF NOT EXISTS users (
                id SERIAL PRIMARY KEY,
                full_name VARCHAR(150) NOT NULL,
                email VARCHAR(255) UNIQUE NOT NULL,
                password VARCHAR(255) NOT NULL,
                role VARCHAR(20) NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        `);
        await client.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE`);
        await client.query(`ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check`);
        await client.query(`ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('volunteer', 'organization', 'admin'))`);

        await client.query(`
            CREATE TABLE IF NOT EXISTS opportunities (
                id SERIAL PRIMARY KEY,
                organization_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                title VARCHAR(200) NOT NULL,
                description TEXT NOT NULL,
                location VARCHAR(200) NOT NULL,
                category VARCHAR(100) NOT NULL,
                event_date DATE NOT NULL,
                slots INTEGER NOT NULL DEFAULT 1 CHECK (slots > 0),
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        `);
        await client.query(`
            CREATE TABLE IF NOT EXISTS applications (
                id SERIAL PRIMARY KEY,
                opportunity_id INTEGER NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
                volunteer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                status VARCHAR(20) NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending', 'accepted', 'rejected')),
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                UNIQUE (opportunity_id, volunteer_id)
            )
        `);
        await client.query('CREATE INDEX IF NOT EXISTS idx_opportunities_organization ON opportunities(organization_id)');
        await client.query('CREATE INDEX IF NOT EXISTS idx_opportunities_category ON opportunities(category)');
        await client.query('CREATE INDEX IF NOT EXISTS idx_applications_volunteer ON applications(volunteer_id)');
        await client.query('CREATE INDEX IF NOT EXISTS idx_applications_opportunity ON applications(opportunity_id)');
        await client.query('CREATE INDEX IF NOT EXISTS idx_users_role ON users(role)');
        await client.query('CREATE INDEX IF NOT EXISTS idx_users_active ON users(is_active)');
        await client.query('COMMIT');
        console.log('VolunteerConnect database migration completed successfully.');
    } catch (error) {
        await client.query('ROLLBACK');
        console.error('Database setup failed:', error.message);
        process.exitCode = 1;
    } finally {
        client.release();
        await pool.end();
    }
}
setupDatabase();
