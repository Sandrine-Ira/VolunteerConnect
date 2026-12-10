
const request = require('supertest');
const app = require('../server');
const pool = require('../db');

describe('VolunteerConnect Application', () => {

    test('should return status 200 for the health endpoint', async () => {
        const response = await request(app).get('/health');

        expect(response.statusCode).toBe(200);
        expect(response.body.status).toBe('VolunteerConnect is running');
    });

    test('should load the homepage successfully', async () => {
        const response = await request(app).get('/');

        expect(response.statusCode).toBe(200);
    });

    // Skip the database test when DATABASE_URL is not configured.
    const databaseTest = process.env.DATABASE_URL ? test : test.skip;

    databaseTest('should connect successfully to PostgreSQL database', async () => {
        const result = await pool.query('SELECT NOW()');

        expect(result.rows.length).toBe(1);
        expect(result.rows[0].now).toBeDefined();
    }, 15000);


    test('admin overview is protected when nobody is logged in', async () => {
        const response = await request(app).get('/api/admin/overview');
        expect(response.statusCode).toBe(401);
    });

    test('admin user management is protected when nobody is logged in', async () => {
        const response = await request(app).get('/api/admin/users');
        expect(response.statusCode).toBe(401);
    });

    test('public registration cannot create an administrator', async () => {
        const response = await request(app).post('/register').send({
            full_name: 'Test Admin',
            email: 'fake-admin@example.com',
            password: 'Password123!',
            role: 'admin'
        });
        expect(response.statusCode).toBe(400);
    });

    // Close the database connection after all tests.
    afterAll(async () => {
        await pool.end();
    }, 15000);

});
