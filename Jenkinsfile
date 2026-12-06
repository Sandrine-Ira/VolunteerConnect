
pipeline {
    agent any

    // Check GitHub for new changes approximately every 2 minutes
    triggers {
        pollSCM('H/2 * * * *')
    }

    stages {

        // 1. Get the latest source code from GitHub
        stage('Checkout') {
            steps {
                checkout scm
            }
        }

        // 2. Install project dependencies
        stage('Install Dependencies') {
            steps {
                sh 'npm ci'
            }
        }

        // 3. Run automated Jest tests
        stage('Automated Testing') {
            steps {
                sh 'npm test'
            }
        }

        // 4. Scan the project for security issues
        stage('Security Scanning') {
            steps {
                sh '/var/lib/jenkins/.local/bin/semgrep scan --config p/security-audit --error .'
            }
        }

        // 5. Confirm the application is ready for deployment
        stage('Build Preparation') {
            steps {
                sh 'echo "VolunteerConnect passed testing and security checks. Ready for deployment."'
            }
        }

        // 6. Trigger deployment on Render
        stage('Deploy to Render') {
            steps {
                withCredentials([string(
                    credentialsId: 'render-deploy-hook',
                    variable: 'RENDER_DEPLOY_HOOK'
                )]) {
                    sh 'curl -fsS -X POST "$RENDER_DEPLOY_HOOK"'
                }
            }
        }
    }
}
