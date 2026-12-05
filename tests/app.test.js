
const request = require('supertest');
const app = require('../server');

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

});
