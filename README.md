# MyPetCare API

REST API for the MyPetCare app, built with Node.js, Express, and MySQL.

## Requirements

- Node.js
- MySQL

## Setup

1. Install dependencies with `npm install`.
2. Create a `.env` file with the following values:

```env
PORT=3000
DB_HOST=localhost
DB_PORT=3306
DB_USER=your_user
DB_PASSWORD=your_password
DB_NAME=mypetcare
JWT_SECRET=replace_with_a_long_random_secret
```

3. Start the API with `npm start`.

The `.env` file and uploaded media are excluded from Git.
