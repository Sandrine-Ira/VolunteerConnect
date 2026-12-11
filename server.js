
require('dotenv').config();

const express = require('express');
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const pool = require('./db');
const client = require('prom-client');

const app = express();
const PORT = process.env.PORT || 3000;

// ---------- PROMETHEUS MONITORING ----------

const register = new client.Registry();

client.collectDefaultMetrics({
    register,
    prefix: 'volunteerconnect_'
});

const httpRequestsTotal = new client.Counter({
    name: 'volunteerconnect_http_requests_total',
    help: 'Total number of HTTP requests',
    labelNames: ['method', 'status_code']
});

const httpRequestDuration = new client.Histogram({
    name: 'volunteerconnect_http_request_duration_seconds',
    help: 'HTTP request response time in seconds',
    labelNames: ['method', 'status_code'],
    buckets: [0.1, 0.3, 0.5, 1, 2, 5]
});

const activeHttpRequests = new client.Gauge({
    name: 'volunteerconnect_http_active_requests',
    help: 'Number of HTTP requests currently being processed'
});

register.registerMetric(httpRequestsTotal);
register.registerMetric(httpRequestDuration);
register.registerMetric(activeHttpRequests);
const SESSION_SECRET =
    process.env.SESSION_SECRET || 'development-only-change-this-secret';

const COOKIE_NAME = 'volunteerconnect_session';
const SESSION_DURATION = 7 * 24 * 60 * 60 * 1000;

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Track HTTP request metrics. The /metrics endpoint is excluded so that
// Prometheus scraping does not inflate the application request counters.
app.use((req, res, next) => {
    if (req.path === '/metrics') {
        return next();
    }

    activeHttpRequests.inc();
    const startTime = process.hrtime.bigint();

    res.on('finish', () => {
        activeHttpRequests.dec();

        const duration =
            Number(process.hrtime.bigint() - startTime) / 1e9;

        const labels = {
            method: req.method,
            status_code: String(res.statusCode)
        };

        httpRequestsTotal.inc(labels);
        httpRequestDuration.observe(labels, duration);
    });

    next();
});

// Prometheus metrics endpoint.
app.get('/metrics', async (req, res) => {
    try {
        res.set('Content-Type', register.contentType);
        res.end(await register.metrics());
    } catch (error) {
        console.error('Metrics collection failed:', error.message);
        res.status(500).end('Unable to collect metrics');
    }
});

app.use(express.static(path.join(__dirname, 'public')));

// ---------- SESSION HELPERS ----------

function sign(value) {
    return crypto
        .createHmac('sha256', SESSION_SECRET)
        .update(value)
        .digest('base64url');
}

function createSession(user) {
    const payload = Buffer.from(JSON.stringify({
        id: user.id,
        full_name: user.full_name,
        email: user.email,
        role: user.role,
        expires: Date.now() + SESSION_DURATION
    })).toString('base64url');

    return `${payload}.${sign(payload)}`;
}

function readSession(req) {
    const cookies = (req.headers.cookie || '').split(';');

    const sessionCookie = cookies.find(cookie =>
        cookie.trim().startsWith(`${COOKIE_NAME}=`)
    );

    if (!sessionCookie) return null;

    try {
        const token = sessionCookie.trim().slice(COOKIE_NAME.length + 1);
        const [payload, signature] = token.split('.');

        if (!payload || !signature) return null;

        const expected = sign(payload);

        const actualBuffer = Buffer.from(signature);
        const expectedBuffer = Buffer.from(expected);

        if (
            actualBuffer.length !== expectedBuffer.length ||
            !crypto.timingSafeEqual(actualBuffer, expectedBuffer)
        ) {
            return null;
        }

        const session = JSON.parse(
            Buffer.from(payload, 'base64url').toString()
        );

        if (!session.id || session.expires < Date.now()) return null;

        return session;
    } catch {
        return null;
    }
}

function setSessionCookie(res, user) {
    const token = createSession(user);

    res.cookie(COOKIE_NAME, token, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        maxAge: SESSION_DURATION,
        path: '/'
    });
}

function clearSessionCookie(res) {
    res.clearCookie(COOKIE_NAME, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: '/'
    });
}

async function requireAuth(req, res, next) {
    const session = readSession(req);
    if (!session) {
        return res.status(401).json({ message: 'Please log in to continue.' });
    }
    try {
        const result = await pool.query(
            'SELECT id, full_name, email, role, is_active FROM users WHERE id = $1',
            [session.id]
        );
        if (!result.rows.length || !result.rows[0].is_active) {
            clearSessionCookie(res);
            return res.status(401).json({ message: 'Your account is unavailable. Please contact an administrator.' });
        }
        req.user = result.rows[0];
        next();
    } catch (error) {
        console.error('Authentication check failed:', error.message);
        res.status(500).json({ message: 'Unable to verify your account.' });
    }
}

function isValidFutureDate(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(value + 'T00:00:00.000Z');
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value &&
        value >= new Date().toISOString().slice(0, 10);
}

function requireRole(role) {
    return (req, res, next) => {
        if (!req.user || req.user.role !== role) {
            return res.status(403).json({
                message: 'You are not allowed to perform this action.'
            });
        }

        next();
    };
}

// ---------- HEALTH CHECKS ----------

app.get('/health', (req, res) => {
    res.json({ status: 'VolunteerConnect is running' });
});

app.get('/db-health', async (req, res) => {
    try {
        await pool.query('SELECT NOW()');
        res.json({ status: 'Database connected successfully' });
    } catch (error) {
        console.error('Database connection failed:', error.message);
        res.status(500).json({ status: 'Database connection failed' });
    }
});

// ---------- REGISTRATION ----------

app.post('/register', async (req, res) => {
    try {
        const { full_name, email, password, role } = req.body;

        if (!full_name || !email || !password || !role) {
            return res.status(400).json({
                message: 'All fields are required.'
            });
        }

        const name = full_name.trim();
        const normalizedEmail = email.trim().toLowerCase();

        if (
            !name ||
            name.length > 150 ||
            !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)
        ) {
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
                message: 'Choose volunteer or organization.'
            });
        }

        const hashedPassword = await bcrypt.hash(password, 12);

        const result = await pool.query(
            `INSERT INTO users (full_name, email, password, role)
             VALUES ($1, $2, $3, $4)
             RETURNING id, full_name, email, role, created_at`,
            [name, normalizedEmail, hashedPassword, role]
        );

        const user = result.rows[0];
        setSessionCookie(res, user);

        res.status(201).json({
            message: 'Your account has been created successfully.',
            user
        });
    } catch (error) {
        if (error.code === '23505') {
            return res.status(409).json({
                message: 'This email is already registered.'
            });
        }

        console.error('Registration error:', error.message);
        res.status(500).json({
            message: 'Registration failed. Please try again.'
        });
    }
});

// ---------- LOGIN AND LOGOUT ----------

app.post('/login', async (req, res) => {
    try {
        const { email, password } = req.body;

        if (!email || !password) {
            return res.status(400).json({
                message: 'Email and password are required.'
            });
        }

        const result = await pool.query(
            `SELECT id, full_name, email, password, role, is_active
             FROM users
             WHERE email = $1`,
            [email.trim().toLowerCase()]
        );

        if (!result.rows.length) {
            return res.status(401).json({
                message: 'Incorrect email or password.'
            });
        }

        const account = result.rows[0];
        if (account.is_active === false) {
            return res.status(403).json({ message: 'This account is inactive. Please contact an administrator.' });
        }
        const passwordMatches = await bcrypt.compare(
            password,
            account.password
        );

        if (!passwordMatches) {
            return res.status(401).json({
                message: 'Incorrect email or password.'
            });
        }

        const user = {
            id: account.id,
            full_name: account.full_name,
            email: account.email,
            role: account.role
        };

        setSessionCookie(res, user);

        res.json({
            message: 'Login successful.',
            user
        });
    } catch (error) {
        console.error('Login error:', error.message);
        res.status(500).json({
            message: 'Unable to log in. Please try again.'
        });
    }
});

app.post('/logout', (req, res) => {
    clearSessionCookie(res);
    res.json({ message: 'You have logged out.' });
});

app.get('/api/me', requireAuth, (req, res) => {
    const { id, full_name, email, role } = req.user;
    res.json({ user: { id, full_name, email, role } });
});

// ---------- OPPORTUNITIES ----------

// Anyone can browse opportunities.
app.get('/api/opportunities', async (req, res) => {
    try {
        const search = `%${(req.query.search || '').trim()}%`;
        const category = (req.query.category || '').trim();

        const result = await pool.query(
            `SELECT o.id, o.title, o.description, o.location,
                    o.category, o.event_date, o.slots, o.created_at,
                    u.full_name AS organization_name,
                    COUNT(a.id)::int AS application_count
             FROM opportunities o
             JOIN users u ON u.id = o.organization_id
             LEFT JOIN applications a ON a.opportunity_id = o.id
             WHERE (o.title ILIKE $1 OR o.description ILIKE $1
                    OR o.location ILIKE $1)
               AND ($2 = '' OR o.category = $2)
             GROUP BY o.id, u.full_name
             ORDER BY o.created_at DESC`,
            [search, category]
        );

        res.json({ opportunities: result.rows });
    } catch (error) {
        console.error('Opportunity listing error:', error.message);
        res.status(500).json({
            message: 'Could not load opportunities.'
        });
    }
});

// Organizations create opportunities.
app.post(
    '/api/opportunities',
    requireAuth,
    requireRole('organization'),
    async (req, res) => {
        try {
            const {
                title, description, location,
                category, event_date, slots
            } = req.body;

            const clean = [title, description, location, category].map(value =>
                typeof value === 'string' ? value.trim() : ''
            );
            if (
                clean.some(value => !value) || clean[0].length > 200 ||
                clean[2].length > 200 || clean[3].length > 100 ||
                !isValidFutureDate(event_date)
            ) {
                return res.status(400).json({
                    message: 'Complete all fields with valid details and choose today or a future event date.'
                });
            }

            const numberOfSlots = Number(slots || 1);

            if (
                !Number.isInteger(numberOfSlots) ||
                numberOfSlots < 1 ||
                numberOfSlots > 10000
            ) {
                return res.status(400).json({
                    message: 'Enter a valid number of volunteer places.'
                });
            }

            const result = await pool.query(
                `INSERT INTO opportunities
                 (organization_id, title, description, location,
                  category, event_date, slots)
                 VALUES ($1, $2, $3, $4, $5, $6, $7)
                 RETURNING *`,
                [
                    req.user.id,
                    clean[0],
                    clean[1],
                    clean[2],
                    clean[3],
                    event_date,
                    numberOfSlots
                ]
            );

            res.status(201).json({
                message: 'Opportunity published successfully.',
                opportunity: result.rows[0]
            });
        } catch (error) {
            console.error('Opportunity creation error:', error.message);
            res.status(500).json({
                message: 'Could not publish the opportunity.'
            });
        }
    }
);

// Organization sees its own opportunities.
app.get(
    '/api/my-opportunities',
    requireAuth,
    requireRole('organization'),
    async (req, res) => {
        try {
            const result = await pool.query(
                `SELECT o.*,
                        COUNT(a.id)::int AS application_count
                 FROM opportunities o
                 LEFT JOIN applications a ON a.opportunity_id = o.id
                 WHERE o.organization_id = $1
                 GROUP BY o.id
                 ORDER BY o.created_at DESC`,
                [req.user.id]
            );

            res.json({ opportunities: result.rows });
        } catch (error) {
            console.error(error.message);
            res.status(500).json({
                message: 'Could not load your opportunities.'
            });
        }
    }
);

// Organization edits its own opportunity.
app.put(
    '/api/opportunities/:id',
    requireAuth,
    requireRole('organization'),
    async (req, res) => {
        try {
            const { title, description, location, category, event_date } = req.body;
            const slots = Number(req.body.slots);
            const fields = [title, description, location, category].map(v => typeof v === 'string' ? v.trim() : '');
            if (fields.some(v => !v) || fields[0].length > 200 || fields[2].length > 200 ||
                fields[3].length > 100 || !isValidFutureDate(event_date) ||
                !Number.isInteger(slots) || slots < 1 || slots > 10000) {
                return res.status(400).json({ message: 'Enter valid opportunity details, a future event date, and 1–10,000 volunteer places.' });
            }
            const result = await pool.query(
                `UPDATE opportunities SET title=$1, description=$2, location=$3,
                    category=$4, event_date=$5, slots=$6
                 WHERE id=$7 AND organization_id=$8
                   AND $6 >= (SELECT COUNT(*) FROM applications WHERE opportunity_id=$7 AND status <> 'rejected')
                 RETURNING *`,
                [fields[0], fields[1], fields[2], fields[3], event_date, slots, req.params.id, req.user.id]
            );

            if (!result.rows.length) {
                return res.status(404).json({
                    message: 'Opportunity not found.'
                });
            }

            res.json({
                message: 'Opportunity updated.',
                opportunity: result.rows[0]
            });
        } catch (error) {
            console.error(error.message);
            res.status(500).json({
                message: 'Could not update opportunity.'
            });
        }
    }
);

// Organization deletes its own opportunity.
app.delete(
    '/api/opportunities/:id',
    requireAuth,
    requireRole('organization'),
    async (req, res) => {
        try {
            const result = await pool.query(
                `DELETE FROM opportunities
                 WHERE id = $1 AND organization_id = $2
                 RETURNING id`,
                [req.params.id, req.user.id]
            );

            if (!result.rows.length) {
                return res.status(404).json({
                    message: 'Opportunity not found.'
                });
            }

            res.json({ message: 'Opportunity deleted.' });
        } catch (error) {
            console.error(error.message);
            res.status(500).json({
                message: 'Could not delete opportunity.'
            });
        }
    }
);

// ---------- VOLUNTEER APPLICATIONS ----------

app.post(
    '/api/opportunities/:id/apply',
    requireAuth,
    requireRole('volunteer'),
    async (req, res) => {
        const client = await pool.connect();
        try {
            await client.query('BEGIN');
            const opportunity = await client.query(
                'SELECT id, slots, event_date FROM opportunities WHERE id=$1 FOR UPDATE',
                [req.params.id]
            );
            if (!opportunity.rowCount) {
                await client.query('ROLLBACK');
                return res.status(404).json({ message: 'Opportunity not found.' });
            }
            if (String(opportunity.rows[0].event_date).slice(0, 10) < new Date().toISOString().slice(0, 10)) {
                await client.query('ROLLBACK');
                return res.status(400).json({ message: 'Applications are closed for this past event.' });
            }
            const duplicate = await client.query(
                'SELECT id FROM applications WHERE opportunity_id=$1 AND volunteer_id=$2',
                [req.params.id, req.user.id]
            );
            if (duplicate.rowCount) {
                await client.query('ROLLBACK');
                return res.status(409).json({ message: 'You have already applied for this opportunity.' });
            }
            const count = await client.query(
                "SELECT COUNT(*)::int AS total FROM applications WHERE opportunity_id=$1 AND status <> 'rejected'",
                [req.params.id]
            );
            if (count.rows[0].total >= opportunity.rows[0].slots) {
                await client.query('ROLLBACK');
                return res.status(409).json({ message: 'This opportunity has no remaining places.' });
            }
            const result = await client.query(
                'INSERT INTO applications (opportunity_id, volunteer_id) VALUES ($1,$2) RETURNING *',
                [req.params.id, req.user.id]
            );
            await client.query('COMMIT');
            res.status(201).json({ message: 'Your application has been submitted.', application: result.rows[0] });
        } catch (error) {
            await client.query('ROLLBACK');
            if (error.code === '23505') return res.status(409).json({ message: 'You have already applied.' });
            console.error(error.message);
            res.status(500).json({ message: 'Could not submit your application.' });
        } finally {
            client.release();
        }
    }
);

// Volunteer sees their applications.
app.get(
    '/api/my-applications',
    requireAuth,
    requireRole('volunteer'),
    async (req, res) => {
        try {
            const result = await pool.query(
                `SELECT a.id, a.status, a.created_at,
                        o.id AS opportunity_id, o.title,
                        o.location, o.event_date, o.category,
                        u.full_name AS organization_name
                 FROM applications a
                 JOIN opportunities o ON o.id = a.opportunity_id
                 JOIN users u ON u.id = o.organization_id
                 WHERE a.volunteer_id = $1
                 ORDER BY a.created_at DESC`,
                [req.user.id]
            );

            res.json({ applications: result.rows });
        } catch (error) {
            console.error(error.message);
            res.status(500).json({
                message: 'Could not load your applications.'
            });
        }
    }
);

// Organization sees applications for its own opportunity.
app.get(
    '/api/opportunities/:id/applications',
    requireAuth,
    requireRole('organization'),
    async (req, res) => {
        try {
            const result = await pool.query(
                `SELECT a.id, a.status, a.created_at,
                        u.full_name, u.email
                 FROM applications a
                 JOIN users u ON u.id = a.volunteer_id
                 JOIN opportunities o ON o.id = a.opportunity_id
                 WHERE a.opportunity_id = $1
                   AND o.organization_id = $2
                 ORDER BY a.created_at DESC`,
                [req.params.id, req.user.id]
            );

            res.json({ applications: result.rows });
        } catch (error) {
            console.error(error.message);
            res.status(500).json({
                message: 'Could not load applications.'
            });
        }
    }
);

// Organization accepts or rejects an application.
app.patch(
    '/api/applications/:id/status',
    requireAuth,
    requireRole('organization'),
    async (req, res) => {
        try {
            const { status } = req.body;

            if (!['accepted', 'rejected'].includes(status)) {
                return res.status(400).json({
                    message: 'Status must be accepted or rejected.'
                });
            }

            const result = await pool.query(
                `UPDATE applications a
                 SET status = $1
                 FROM opportunities o
                 WHERE a.opportunity_id = o.id
                   AND a.id = $2
                   AND o.organization_id = $3
                 RETURNING a.*`,
                [status, req.params.id, req.user.id]
            );

            if (!result.rows.length) {
                return res.status(404).json({
                    message: 'Application not found.'
                });
            }

            res.json({
                message: `Application ${status}.`,
                application: result.rows[0]
            });
        } catch (error) {
            console.error(error.message);
            res.status(500).json({
                message: 'Could not update application.'
            });
        }
    }
);

// ---------- DASHBOARD SUMMARY ----------

app.get('/api/dashboard', requireAuth, async (req, res) => {
    try {
        if (req.user.role === 'volunteer') {
            const result = await pool.query(
                `SELECT
                    COUNT(*)::int AS total_applications,
                    COUNT(*) FILTER (WHERE status = 'accepted')::int
                        AS accepted_applications,
                    COUNT(*) FILTER (WHERE status = 'pending')::int
                        AS pending_applications
                 FROM applications
                 WHERE volunteer_id = $1`,
                [req.user.id]
            );

            return res.json({
                role: 'volunteer',
                stats: result.rows[0]
            });
        }

        const result = await pool.query(
            `SELECT
                COUNT(DISTINCT o.id)::int AS total_opportunities,
                COUNT(a.id)::int AS total_applications,
                COUNT(a.id) FILTER (WHERE a.status = 'pending')::int
                    AS pending_applications
             FROM opportunities o
             LEFT JOIN applications a ON a.opportunity_id = o.id
             WHERE o.organization_id = $1`,
            [req.user.id]
        );

        res.json({
            role: 'organization',
            stats: result.rows[0]
        });
    } catch (error) {
        console.error(error.message);
        res.status(500).json({
            message: 'Could not load dashboard.'
        });
    }
});


// ---------- PROFILE AND APPLICATION MANAGEMENT ----------

app.put('/api/profile', requireAuth, async (req, res) => {
    try {
        const fullName = String(req.body.full_name || '').trim();
        const email = String(req.body.email || '').trim().toLowerCase();
        const password = String(req.body.password || '');
        if (!fullName || fullName.length > 150 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            return res.status(400).json({ message: 'Enter a valid name and email address.' });
        }
        let result;
        if (password) {
            if (password.length < 8) return res.status(400).json({ message: 'New password must contain at least 8 characters.' });
            const hash = await bcrypt.hash(password, 12);
            result = await pool.query('UPDATE users SET full_name=$1, email=$2, password=$3 WHERE id=$4 RETURNING id, full_name, email, role', [fullName, email, hash, req.user.id]);
        } else {
            result = await pool.query('UPDATE users SET full_name=$1, email=$2 WHERE id=$3 RETURNING id, full_name, email, role', [fullName, email, req.user.id]);
        }
        setSessionCookie(res, result.rows[0]);
        res.json({ message: 'Your profile has been updated.', user: result.rows[0] });
    } catch (error) {
        if (error.code === '23505') return res.status(409).json({ message: 'That email address is already in use.' });
        console.error(error.message);
        res.status(500).json({ message: 'Could not update your profile.' });
    }
});

app.delete('/api/my-applications/:id', requireAuth, requireRole('volunteer'), async (req, res) => {
    try {
        const result = await pool.query("DELETE FROM applications WHERE id=$1 AND volunteer_id=$2 AND status='pending' RETURNING id", [req.params.id, req.user.id]);
        if (!result.rowCount) return res.status(404).json({ message: 'Pending application not found. Accepted or rejected applications cannot be withdrawn here.' });
        res.json({ message: 'Application withdrawn.' });
    } catch (error) {
        console.error(error.message);
        res.status(500).json({ message: 'Could not withdraw application.' });
    }
});

app.delete('/api/applications/:id', requireAuth, requireRole('organization'), async (req, res) => {
    try {
        const result = await pool.query(
            'DELETE FROM applications a USING opportunities o WHERE a.opportunity_id=o.id AND a.id=$1 AND o.organization_id=$2 RETURNING a.id',
            [req.params.id, req.user.id]
        );
        if (!result.rowCount) return res.status(404).json({ message: 'Application not found.' });
        res.json({ message: 'Application removed.' });
    } catch (error) {
        console.error(error.message);
        res.status(500).json({ message: 'Could not remove application.' });
    }
});

/* Administrator API: all endpoints require a current active admin account. */
const adminRouter = express.Router();
adminRouter.get('/overview', async (req, res) => {
    try {
        const [users, opportunities, applications] = await Promise.all([
            pool.query(`SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE is_active)::int AS active,
                COUNT(*) FILTER (WHERE NOT is_active)::int AS inactive
                FROM users`),
            pool.query('SELECT COUNT(*)::int AS total FROM opportunities'),
            pool.query('SELECT COUNT(*)::int AS total FROM applications')
        ]);
        res.json({ users: users.rows[0], opportunities: opportunities.rows[0], applications: applications.rows[0] });
    } catch (error) {
        console.error(error.message);
        res.status(500).json({ message: 'Could not load platform statistics.' });
    }
});
adminRouter.get('/users', async (req, res) => {
    try {
        const search = `%${String(req.query.search || '').trim()}%`;
        const role = String(req.query.role || '');
        const result = await pool.query(
            `SELECT id, full_name, email, role, is_active, created_at
             FROM users
             WHERE (full_name ILIKE $1 OR email ILIKE $1)
               AND ($2 = '' OR role = $2)
             ORDER BY created_at DESC LIMIT 250`,
            [search, role]
        );
        res.json({ users: result.rows });
    } catch (error) {
        console.error(error.message);
        res.status(500).json({ message: 'Could not load users.' });
    }
});
adminRouter.patch('/users/:id/status', async (req, res) => {
    const id = Number(req.params.id);
    const active = req.body.is_active;
    if (!Number.isInteger(id) || id < 1 || typeof active !== 'boolean') {
        return res.status(400).json({ message: 'A valid user and account status are required.' });
    }
    if (id === Number(req.user.id) && active === false) {
        return res.status(400).json({ message: 'You cannot deactivate your own administrator account.' });
    }
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        await client.query('SELECT pg_advisory_xact_lock(684201)');
        const target = await client.query('SELECT id, role, is_active FROM users WHERE id = $1 FOR UPDATE', [id]);
        if (!target.rows.length) {
            await client.query('ROLLBACK');
            return res.status(404).json({ message: 'User not found.' });
        }
        if (target.rows[0].role === 'admin' && active === false) {
            const admins = await client.query("SELECT COUNT(*)::int AS total FROM users WHERE role = 'admin' AND is_active = TRUE");
            if (admins.rows[0].total <= 1) {
                await client.query('ROLLBACK');
                return res.status(400).json({ message: 'The last active administrator cannot be deactivated.' });
            }
        }
        const updated = await client.query(
            'UPDATE users SET is_active = $1 WHERE id = $2 RETURNING id, full_name, email, role, is_active, created_at',
            [active, id]
        );
        await client.query('COMMIT');
        res.json({ message: active ? 'Account activated.' : 'Account deactivated.', user: updated.rows[0] });
    } catch (error) {
        await client.query('ROLLBACK');
        console.error(error.message);
        res.status(500).json({ message: 'Could not update account status.' });
    } finally {
        client.release();
    }
});
adminRouter.put('/users/:id', async (req, res) => {
    const id = Number(req.params.id);
    const fullName = String(req.body.full_name || '').trim();
    const email = String(req.body.email || '').trim().toLowerCase();
    const role = String(req.body.role || '');
    if (!Number.isInteger(id) || id < 1 || !fullName || fullName.length > 150 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
        !['volunteer', 'organization', 'admin'].includes(role)) {
        return res.status(400).json({ message: 'Provide a valid name, email, and account type.' });
    }
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        await client.query('SELECT pg_advisory_xact_lock(684201)');
        const target = await client.query('SELECT id,role,is_active FROM users WHERE id=$1 FOR UPDATE', [id]);
        if (!target.rowCount) {
            await client.query('ROLLBACK');
            return res.status(404).json({ message: 'User not found.' });
        }
        if (id === Number(req.user.id) && role !== 'admin') {
            await client.query('ROLLBACK');
            return res.status(400).json({ message: 'You cannot remove your own administrator role.' });
        }
        if (target.rows[0].role === 'admin' && target.rows[0].is_active && role !== 'admin') {
            const admins = await client.query("SELECT COUNT(*)::int AS total FROM users WHERE role='admin' AND is_active=TRUE");
            if (admins.rows[0].total <= 1) {
                await client.query('ROLLBACK');
                return res.status(400).json({ message: 'The last active administrator cannot be changed to another role.' });
            }
        }
        const result = await client.query(
            'UPDATE users SET full_name=$1,email=$2,role=$3 WHERE id=$4 RETURNING id,full_name,email,role,is_active,created_at',
            [fullName,email,role,id]
        );
        await client.query('COMMIT');
        res.json({ message: 'User details updated.', user: result.rows[0] });
    } catch (error) {
        await client.query('ROLLBACK');
        if (error.code === '23505') return res.status(409).json({ message: 'That email address is already in use.' });
        console.error(error.message);
        res.status(500).json({ message: 'Could not update user.' });
    } finally { client.release(); }
});
adminRouter.delete('/users/:id', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ message: 'Invalid user ID.' });
    if (id === Number(req.user.id)) return res.status(400).json({ message: 'You cannot delete your own administrator account.' });
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        await client.query('SELECT pg_advisory_xact_lock(684201)');
        const target = await client.query('SELECT id,role,is_active FROM users WHERE id=$1 FOR UPDATE', [id]);
        if (!target.rowCount) { await client.query('ROLLBACK'); return res.status(404).json({ message: 'User not found.' }); }
        if (target.rows[0].role === 'admin' && target.rows[0].is_active) {
            const admins = await client.query("SELECT COUNT(*)::int AS total FROM users WHERE role='admin' AND is_active=TRUE");
            if (admins.rows[0].total <= 1) { await client.query('ROLLBACK'); return res.status(400).json({ message: 'The last active administrator cannot be deleted.' }); }
        }
        await client.query('DELETE FROM users WHERE id=$1', [id]);
        await client.query('COMMIT');
        res.json({ message: 'User account and associated records deleted.' });
    } catch (error) {
        await client.query('ROLLBACK');
        console.error(error.message);
        res.status(500).json({ message: 'Could not delete user.' });
    } finally { client.release(); }
});
adminRouter.put('/opportunities/:id', async (req, res) => {
    const id = Number(req.params.id);
    const title = typeof req.body.title === 'string' ? req.body.title.trim() : '';
    const description = typeof req.body.description === 'string' ? req.body.description.trim() : '';
    const location = typeof req.body.location === 'string' ? req.body.location.trim() : '';
    const category = typeof req.body.category === 'string' ? req.body.category.trim() : '';
    const eventDate = req.body.event_date;
    const slots = Number(req.body.slots);
    if (!Number.isInteger(id) || id < 1 || !title || title.length > 200 ||
        !description || !location || location.length > 200 || !category || category.length > 100 ||
        !isValidFutureDate(eventDate) || !Number.isInteger(slots) || slots < 1 || slots > 10000) {
        return res.status(400).json({ message: 'Enter valid opportunity details, a future event date, and 1–10,000 volunteer places.' });
    }
    try {
        const result = await pool.query(
            `UPDATE opportunities SET title=$1,description=$2,location=$3,category=$4,event_date=$5,slots=$6
             WHERE id=$7 AND $6 >= (SELECT COUNT(*) FROM applications WHERE opportunity_id=$7 AND status <> 'rejected')
             RETURNING *`,
            [title,description,location,category,eventDate,slots,id]
        );
        if (!result.rowCount) return res.status(404).json({
            message: 'Opportunity not found, or capacity is below existing non-rejected applications.'
        });
        res.json({ message: 'Opportunity updated.', opportunity: result.rows[0] });
    } catch (error) {
        console.error(error.message);
        res.status(500).json({ message: 'Could not update opportunity.' });
    }
});
adminRouter.get('/applications', async (req, res) => {
    try {
        const result = await pool.query(`SELECT a.id,a.status,a.created_at,o.id AS opportunity_id,o.title AS opportunity_title,v.full_name AS volunteer_name,v.email AS volunteer_email,u.full_name AS organization_name
            FROM applications a JOIN opportunities o ON o.id=a.opportunity_id JOIN users v ON v.id=a.volunteer_id JOIN users u ON u.id=o.organization_id
            ORDER BY a.created_at DESC LIMIT 500`);
        res.json({ applications: result.rows });
    } catch (error) { console.error(error.message); res.status(500).json({ message: 'Could not load applications.' }); }
});
adminRouter.patch('/applications/:id/status', async (req, res) => {
    const status = String(req.body.status || '');
    if (!['pending','accepted','rejected'].includes(status)) return res.status(400).json({ message: 'Choose a valid application status.' });
    try {
        const result = await pool.query('UPDATE applications SET status=$1 WHERE id=$2 RETURNING *', [status,req.params.id]);
        if (!result.rowCount) return res.status(404).json({ message: 'Application not found.' });
        res.json({ message: 'Application status updated.', application: result.rows[0] });
    } catch (error) { console.error(error.message); res.status(500).json({ message: 'Could not update application.' }); }
});
adminRouter.delete('/applications/:id', async (req, res) => {
    try {
        const result = await pool.query('DELETE FROM applications WHERE id=$1 RETURNING id', [req.params.id]);
        if (!result.rowCount) return res.status(404).json({ message: 'Application not found.' });
        res.json({ message: 'Application deleted.' });
    } catch (error) { console.error(error.message); res.status(500).json({ message: 'Could not delete application.' }); }
});
adminRouter.get('/opportunities', async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT o.id, o.title, o.description, o.location, o.category, o.event_date, o.slots, o.created_at,
                    u.full_name AS organization_name, u.email AS organization_email,
                    COUNT(a.id)::int AS application_count
             FROM opportunities o
             JOIN users u ON u.id = o.organization_id
             LEFT JOIN applications a ON a.opportunity_id = o.id
             GROUP BY o.id, u.full_name, u.email
             ORDER BY o.created_at DESC LIMIT 250`
        );
        res.json({ opportunities: result.rows });
    } catch (error) {
        console.error(error.message);
        res.status(500).json({ message: 'Could not load opportunities.' });
    }
});
adminRouter.delete('/opportunities/:id', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ message: 'Invalid opportunity ID.' });
    try {
        const result = await pool.query('DELETE FROM opportunities WHERE id = $1 RETURNING id', [id]);
        if (!result.rowCount) return res.status(404).json({ message: 'Opportunity not found.' });
        res.json({ message: 'Opportunity and its applications have been removed.' });
    } catch (error) {
        console.error(error.message);
        res.status(500).json({ message: 'Could not remove opportunity.' });
    }
});
app.use('/api/admin', requireAuth, requireRole('admin'), adminRouter);

// ---------- SERVER ----------

if (require.main === module) {
    if (process.env.NODE_ENV === 'production' &&
        !process.env.SESSION_SECRET) {
        console.error('SESSION_SECRET must be configured in production.');
        process.exit(1);
    }

    app.listen(PORT, () => {
        console.log(`VolunteerConnect running on port ${PORT}`);
    });
}

module.exports = app;
