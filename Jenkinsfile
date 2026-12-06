
pipeline {
    agent any

    stages {

        stage('Checkout') {
            steps {
                checkout scm
            }
        }

        stage('Install Dependencies') {
            steps {
                sh 'npm ci'
            }
        }

        stage('Automated Testing') {
            steps {
                sh 'npm test'
            }
        }

        stage('Security Scanning') {
            steps {
                sh '/var/lib/jenkins/.local/bin/semgrep scan --config p/security-audit --error .'
            }
        }

        stage('Build Preparation') {
            steps {
                sh 'echo "VolunteerConnect is ready for deployment"'
            }
        }

        stage('Deploy to Render') {
            steps {
                withCredentials([string(
                    credentialsId: 'render-deploy-hook',
                    variable: 'RENDER_DEPLOY_HOOK'
                )]) {
                    sh 'curl -X POST "$RENDER_DEPLOY_HOOK"'
                }
            }
        }
    }
}
