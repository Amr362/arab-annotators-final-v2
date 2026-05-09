# Arab Annotators Platform 🧩

Arab Annotators is an AI-powered annotation task platform designed to streamline the process of data labeling and annotation for Arabic language tasks.

## Features 🚀

- **AI-Powered Assistance**: Integrated with Gemini and OpenRouter for automated task analysis and generation.
- **Task Management**: Create, assign, and track annotation tasks with ease.
- **Role-Based Access**: Secure login system with Admin and Tasker roles.
- **Persistence**: SQLite database for reliable data storage.
- **File Management**: Support for local and Cloudinary storage.
- **Notifications**: In-app, Email (SMTP), and Webhook notifications.
- **Analytics**: Built-in dashboard for tracking progress and performance.

## Tech Stack 🛠️

- **Backend**: Node.js, Express.js
- **Frontend**: Vanilla JS, Tailwind CSS
- **Database**: SQLite (via @libsql/client)
- **AI**: LangChain, Google Generative AI, OpenAI
- **Deployment**: Optimized for Railway

## Quick Start ⚡

### Prerequisites
- Node.js (v18+)
- npm or pnpm

### Installation
1. Clone the repository
2. Install dependencies:
   ```bash
   npm install
   ```
3. Copy `.env.example` to `.env` and fill in your credentials.
4. Start the server:
   ```bash
   npm start
   ```

## Deployment on Railway 🚂

This project is pre-configured for Railway.
1. Connect your GitHub repository to Railway.
2. Set the environment variables listed in `.env.example`.
3. Railway will automatically detect the `railway.json` and `package.json` to build and deploy the app.

## License 📄
MIT
