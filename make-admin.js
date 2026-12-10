require('dotenv').config();
const pool = require('./db');

async function promoteAdministrator() {
    const email = String(process.env.ADMIN_EMAIL || '').trim().toLowerCase();
    if (!email) {
        console.error('Set ADMIN_EMAIL to the existing account email before running this script.');
        process.exitCode = 1;
        await pool.end();
        return;
    }
    try {
        const result = await pool.query(
            `UPDATE users SET role = 'admin', is_active = TRUE
             WHERE LOWER(email) = $1
             RETURNING id, full_name, email, role`,
            [email]
        );
        if (!result.rowCount) {
            console.error('No account found. Register this email as a normal volunteer first, then run this script again.');
            process.exitCode = 1;
        } else {
            console.log('Administrator account enabled:', result.rows[0].email);
            console.log('Log in using the password already set for this account.');
        }
    } catch (error) {
        console.error('Could not promote administrator:', error.message);
        process.exitCode = 1;
    } finally {
        await pool.end();
    }
}
promoteAdministrator();
