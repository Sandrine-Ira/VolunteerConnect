
document.addEventListener('DOMContentLoaded', () => {
    const pages = [
        'home', 'opportunities', 'about',
        'register', 'login', 'dashboard'
    ];

    let currentUser = null;
    let toastTimer;

    const $ = (selector) => document.querySelector(selector);

    function escapeHTML(value = '') {
        return String(value).replace(/[&<>"']/g, character => ({
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            '"': '&quot;',
            "'": '&#039;'
        })[character]);
    }

    async function api(url, options = {}) {
        const response = await fetch(url, {
            credentials: 'same-origin',
            ...options,
            headers: {
                ...(options.body ? { 'Content-Type': 'application/json' } : {}),
                ...options.headers
            }
        });

        const result = await response.json().catch(() => ({}));

        if (!response.ok) {
            if (response.status === 401) {
                currentUser = null;
                updateNavigation();
            }
            throw new Error(result.message || 'Something went wrong.');
        }

        return result;
    }

    function showToast(message, type = 'success') {
        const toast = $('#toast');
        toast.textContent = message;
        toast.className = `toast show ${type}`;

        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => {
            toast.classList.remove('show');
        }, 3500);
    }

    function showMessage(selector, message, type = 'error') {
        const element = $(selector);
        element.textContent = message;
        element.className = `form-message ${type}`;
    }

    function updateNavigation() {
        $('#guestActions').classList.toggle('hidden', Boolean(currentUser));
        $('#userActions').classList.toggle('hidden', !currentUser);
        $('#dashboardNav').classList.toggle('hidden', !currentUser);

        if (currentUser) {
            $('#welcomeUser').textContent = `Hello, ${currentUser.full_name}`;
        }

        $('#mainNav').classList.remove('nav-open');
        $('#menuToggle').setAttribute('aria-expanded', 'false');
    }

    function navigate(page) {
        if (!pages.includes(page)) page = 'home';

        if (page === 'dashboard' && !currentUser) {
            page = 'login';
        }

        document.querySelectorAll('.page').forEach(section => {
            section.classList.add('hidden');
        });

        const selectedPage = $(`#${page}Page`);
        if (selectedPage) selectedPage.classList.remove('hidden');

        document.querySelectorAll('#mainNav a').forEach(link => {
            link.classList.toggle('active', link.dataset.page === page);
        });

        $('#mainNav').classList.remove('nav-open');
        $('#menuToggle').setAttribute('aria-expanded', 'false');

        window.scrollTo({ top: 0, behavior: 'smooth' });

        if (page === 'opportunities') loadOpportunities();
        if (page === 'dashboard') loadDashboard();

        history.replaceState(null, '', `#${page}`);
    }

    // Navigation buttons and links
    document.addEventListener('click', event => {
        const pageControl = event.target.closest('[data-page]');

        if (pageControl) {
            event.preventDefault();
            navigate(pageControl.dataset.page);
        }
    });

    $('#menuToggle').addEventListener('click', () => {
        const isOpen = $('#mainNav').classList.toggle('nav-open');
        $('#menuToggle').setAttribute('aria-expanded', String(isOpen));
    });

    // ---------- REGISTRATION ----------

    $('#registrationForm').addEventListener('submit', async event => {
        event.preventDefault();

        const form = event.currentTarget;
        const button = form.querySelector('button[type="submit"]');
        const formData = Object.fromEntries(new FormData(form));

        button.disabled = true;
        button.textContent = 'Creating account...';
        showMessage('#registerMessage', '');

        try {
            const result = await api('/register', {
                method: 'POST',
                body: JSON.stringify(formData)
            });

            currentUser = result.user;
            updateNavigation();
            form.reset();

            showToast(result.message);
            navigate('dashboard');
        } catch (error) {
            showMessage('#registerMessage', error.message);
        } finally {
            button.disabled = false;
            button.textContent = 'Create account';
        }
    });

    // ---------- LOGIN ----------

    $('#loginForm').addEventListener('submit', async event => {
        event.preventDefault();

        const form = event.currentTarget;
        const button = form.querySelector('button[type="submit"]');
        const formData = Object.fromEntries(new FormData(form));

        button.disabled = true;
        button.textContent = 'Logging in...';
        showMessage('#loginMessage', '');

        try {
            const result = await api('/login', {
                method: 'POST',
                body: JSON.stringify(formData)
            });

            currentUser = result.user;
            updateNavigation();
            form.reset();

            showToast(result.message);
            navigate('dashboard');
        } catch (error) {
            showMessage('#loginMessage', error.message);
        } finally {
            button.disabled = false;
            button.textContent = 'Log in';
        }
    });

    // ---------- LOGOUT ----------

    $('#logoutButton').addEventListener('click', async () => {
        try {
            await api('/logout', { method: 'POST' });
            currentUser = null;
            updateNavigation();
            navigate('home');
            showToast('You have logged out.');
        } catch (error) {
            showToast(error.message, 'error');
        }
    });

    // ---------- OPPORTUNITY LIST ----------

    async function loadOpportunities() {
        const container = $('#opportunityList');
        container.innerHTML = '<p class="loading-message">Loading opportunities...</p>';

        const search = $('#opportunitySearch').value.trim();
        const category = $('#categoryFilter').value;

        const query = new URLSearchParams({ search, category });

        try {
            const result = await api(`/api/opportunities?${query}`);
            const opportunities = result.opportunities || [];

            $('#opportunityCount').textContent =
                `${opportunities.length} opportunity${opportunities.length === 1 ? '' : 'ies'} found`;

            if (!opportunities.length) {
                container.innerHTML = `
                    <div class="empty-state">
                        <span>🌱</span>
                        <h3>No opportunities found</h3>
                        <p>Try another search or check back later.</p>
                    </div>`;
                return;
            }

            container.innerHTML = opportunities.map(opportunity => `
                <article class="opportunity-card">
                    <div class="opportunity-card-top">
                        <span class="category-tag">${escapeHTML(opportunity.category)}</span>
                        <span class="opportunity-symbol">🌿</span>
                    </div>
                    <h3>${escapeHTML(opportunity.title)}</h3>
                    <p class="opportunity-description">${escapeHTML(opportunity.description)}</p>
                    <div class="opportunity-meta">
                        <span>📍 ${escapeHTML(opportunity.location)}</span>
                        <span>📅 ${escapeHTML(formatDate(opportunity.event_date))}</span>
                        <span>🏢 ${escapeHTML(opportunity.organization_name)}</span>
                    </div>
                    <div class="opportunity-card-bottom">
                        <span>${Number(opportunity.slots)} volunteer places</span>
                        <button class="button button-primary apply-button"
                            data-apply="${Number(opportunity.id)}">
                            Apply now
                        </button>
                    </div>
                </article>
            `).join('');
        } catch (error) {
            container.innerHTML = `
                <div class="empty-state">
                    <h3>Unable to load opportunities</h3>
                    <p>${escapeHTML(error.message)}</p>
                    <button class="button button-primary" id="retryOpportunities">Try again</button>
                </div>`;
        }
    }

    function formatDate(value) {
        if (!value) return 'Date to be confirmed';

        const date = new Date(`${String(value).slice(0, 10)}T00:00:00`);

        if (Number.isNaN(date.getTime())) return String(value);

        return date.toLocaleDateString(undefined, {
            day: 'numeric',
            month: 'short',
            year: 'numeric'
        });
    }

    $('#searchButton').addEventListener('click', loadOpportunities);

    $('#opportunitySearch').addEventListener('keydown', event => {
        if (event.key === 'Enter') loadOpportunities();
    });

    $('#categoryFilter').addEventListener('change', loadOpportunities);

    $('#opportunityList').addEventListener('click', async event => {
        if (event.target.id === 'retryOpportunities') {
            loadOpportunities();
            return;
        }

        const button = event.target.closest('[data-apply]');
        if (!button) return;

        if (!currentUser) {
            showToast('Please log in as a volunteer to apply.', 'error');
            navigate('login');
            return;
        }

        if (currentUser.role !== 'volunteer') {
            showToast('Only volunteer accounts can apply.', 'error');
            return;
        }

        button.disabled = true;
        button.textContent = 'Applying...';

        try {
            const result = await api(
                `/api/opportunities/${button.dataset.apply}/apply`,
                { method: 'POST', body: JSON.stringify({}) }
            );

            showToast(result.message);
        } catch (error) {
            showToast(error.message, 'error');
        } finally {
            button.disabled = false;
            button.textContent = 'Apply now';
        }
    });

    // ---------- DASHBOARD ----------

    async function loadDashboard() {
        if (!currentUser) {
            navigate('login');
            return;
        }

        $('#dashboardTitle').textContent =
            `Welcome, ${currentUser.full_name}`;

        $('#dashboardSubtitle').textContent =
            currentUser.role === 'volunteer'
                ? 'Your volunteering journey starts here.'
                : 'Manage your community opportunities here.';

        $('#volunteerDashboard').classList.toggle(
            'hidden', currentUser.role !== 'volunteer'
        );

        $('#organizationDashboard').classList.toggle(
            'hidden', currentUser.role !== 'organization'
        );

        try {
            const result = await api('/api/dashboard');
            const stats = result.stats;

            if (currentUser.role === 'volunteer') {
                $('#dashboardStats').innerHTML = `
                    <article class="stat-card">
                        <span>Total applications</span>
                        <strong>${Number(stats.total_applications)}</strong>
                    </article>
                    <article class="stat-card">
                        <span>Accepted</span>
                        <strong>${Number(stats.accepted_applications)}</strong>
                    </article>
                    <article class="stat-card">
                        <span>Pending</span>
                        <strong>${Number(stats.pending_applications)}</strong>
                    </article>
                `;

                await loadMyApplications();
            } else {
                $('#dashboardStats').innerHTML = `
                    <article class="stat-card">
                        <span>Your opportunities</span>
                        <strong>${Number(stats.total_opportunities)}</strong>
                    </article>
                    <article class="stat-card">
                        <span>Total applications</span>
                        <strong>${Number(stats.total_applications)}</strong>
                    </article>
                    <article class="stat-card">
                        <span>Pending applications</span>
                        <strong>${Number(stats.pending_applications)}</strong>
                    </article>
                `;

                await loadMyOpportunities();
            }
        } catch (error) {
            showToast(error.message, 'error');
        }
    }

    // ---------- VOLUNTEER APPLICATIONS ----------

    async function loadMyApplications() {
        const container = $('#myApplications');
        container.innerHTML = '<p class="loading-message">Loading your applications...</p>';

        try {
            const result = await api('/api/my-applications');
            const applications = result.applications || [];

            if (!applications.length) {
                container.innerHTML = `
                    <div class="empty-state">
                        <span>💚</span>
                        <h3>Your journey starts here</h3>
                        <p>You haven't applied for any opportunities yet.</p>
                    </div>`;
                return;
            }

            container.innerHTML = applications.map(application => `
                <article class="application-item">
                    <div>
                        <h3>${escapeHTML(application.title)}</h3>
                        <p>${escapeHTML(application.organization_name)} · ${escapeHTML(application.location)}</p>
                        <small>${escapeHTML(formatDate(application.event_date))}</small>
                    </div>
                    <span class="status-tag status-${escapeHTML(application.status)}">
                        ${escapeHTML(application.status)}
                    </span>
                </article>
            `).join('');
        } catch (error) {
            container.innerHTML = `<p class="form-message error">${escapeHTML(error.message)}</p>`;
        }
    }

    // ---------- ORGANIZATION OPPORTUNITIES ----------

    async function loadMyOpportunities() {
        const container = $('#organizationOpportunities');
        container.innerHTML = '<p class="loading-message">Loading your opportunities...</p>';

        try {
            const result = await api('/api/my-opportunities');
            const opportunities = result.opportunities || [];

            if (!opportunities.length) {
                container.innerHTML = `
                    <div class="empty-state">
                        <span>📢</span>
                        <h3>No published opportunities yet</h3>
                        <p>Publish your first opportunity using the form.</p>
                    </div>`;
                return;
            }

            container.innerHTML = opportunities.map(opportunity => `
                <article class="application-item organization-item">
                    <div>
                        <h3>${escapeHTML(opportunity.title)}</h3>
                        <p>${escapeHTML(opportunity.location)} · ${escapeHTML(formatDate(opportunity.event_date))}</p>
                        <small>${Number(opportunity.application_count)} applications</small>
                        <div class="item-actions">
                            <button class="text-button" data-view-applications="${Number(opportunity.id)}">
                                View applications
                            </button>
                            <button class="text-button danger-text" data-delete-opportunity="${Number(opportunity.id)}">
                                Delete
                            </button>
                        </div>
                    </div>
                </article>
            `).join('');
        } catch (error) {
            container.innerHTML = `<p class="form-message error">${escapeHTML(error.message)}</p>`;
        }
    }

    // ---------- PUBLISH OPPORTUNITY ----------

    $('#opportunityForm').addEventListener('submit', async event => {
        event.preventDefault();

        const form = event.currentTarget;
        const button = form.querySelector('button[type="submit"]');
        const formData = Object.fromEntries(new FormData(form));

        button.disabled = true;
        button.textContent = 'Publishing...';
        showMessage('#opportunityMessage', '');

        try {
            const result = await api('/api/opportunities', {
                method: 'POST',
                body: JSON.stringify(formData)
            });

            form.reset();
            showMessage('#opportunityMessage', result.message, 'success');
            showToast(result.message);

            await loadDashboard();
        } catch (error) {
            showMessage('#opportunityMessage', error.message);
        } finally {
            button.disabled = false;
            button.textContent = 'Publish opportunity';
        }
    });

    // ---------- VIEW APPLICATIONS AND DELETE OPPORTUNITY ----------

    $('#organizationOpportunities').addEventListener('click', async event => {
        const viewButton = event.target.closest('[data-view-applications]');
        const deleteButton = event.target.closest('[data-delete-opportunity]');

        if (viewButton) {
            const opportunityId = viewButton.dataset.viewApplications;
            const dialog = $('#applicationsDialog');
            const container = $('#modalApplications');

            container.innerHTML = '<p class="loading-message">Loading applications...</p>';
            dialog.showModal();

            try {
                const result = await api(
                    `/api/opportunities/${opportunityId}/applications`
                );

                const applications = result.applications || [];

                if (!applications.length) {
                    container.innerHTML = '<div class="empty-state"><p>No applications yet.</p></div>';
                    return;
                }

                container.innerHTML = applications.map(application => `
                    <article class="application-item">
                        <div>
                            <h3>${escapeHTML(application.full_name)}</h3>
                            <p>${escapeHTML(application.email)}</p>
                            <span class="status-tag status-${escapeHTML(application.status)}">
                                ${escapeHTML(application.status)}
                            </span>
                        </div>
                        <div class="item-actions">
                            ${application.status === 'pending' ? `
                                <button class="button button-primary small-button"
                                    data-update-application="${Number(application.id)}"
                                    data-status="accepted">Accept</button>
                                <button class="button button-outline small-button"
                                    data-update-application="${Number(application.id)}"
                                    data-status="rejected">Reject</button>
                            ` : ''}
                        </div>
                    </article>
                `).join('');
            } catch (error) {
                container.innerHTML = `<p class="form-message error">${escapeHTML(error.message)}</p>`;
            }
        }

        if (deleteButton) {
            const opportunityId = deleteButton.dataset.deleteOpportunity;

            if (!confirm('Are you sure you want to delete this opportunity? Its applications will also be deleted.')) {
                return;
            }

            try {
                const result = await api(`/api/opportunities/${opportunityId}`, {
                    method: 'DELETE'
                });

                showToast(result.message);
                await loadDashboard();
            } catch (error) {
                showToast(error.message, 'error');
            }
        }
    });

    $('#modalApplications').addEventListener('click', async event => {
        const button = event.target.closest('[data-update-application]');
        if (!button) return;

        button.disabled = true;

        try {
            const result = await api(
                `/api/applications/${button.dataset.updateApplication}/status`,
                {
                    method: 'PATCH',
                    body: JSON.stringify({ status: button.dataset.status })
                }
            );

            showToast(result.message);

            const opportunityButton = $('#organizationOpportunities [data-view-applications]');
            if (opportunityButton) {
                opportunityButton.click();
            }

            await loadDashboard();
        } catch (error) {
            showToast(error.message, 'error');
            button.disabled = false;
        }
    });

    $('#closeApplications').addEventListener('click', () => {
        $('#applicationsDialog').close();
    });

    // ---------- RESTORE LOGIN SESSION ----------

    async function initializeApp() {
        updateNavigation();

        try {
            const result = await api('/api/me');
            currentUser = result.user;
            updateNavigation();
        } catch {
            currentUser = null;
            updateNavigation();
        }

        const initialPage = location.hash.replace('#', '');
        navigate(pages.includes(initialPage) ? initialPage : 'home');
    }

    initializeApp();
});
