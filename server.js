require('dotenv').config();
const express = require('express');
const fs = require('fs');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const multer = require('multer');
const path = require('path');
const pool = require('./db');
const auth = require('./authMiddleware');

const app = express();
app.use(cors());
app.use(express.json());
const uploadDir = path.join(__dirname, 'uploads');
fs.mkdirSync(uploadDir, { recursive: true });
app.use('/uploads', express.static(uploadDir));

const MONTHS_ID = [
  'Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun',
  'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des',
];

function formatMonthLabel(dateVal) {
  const d = new Date(dateVal);
  return MONTHS_ID[d.getMonth()];
}

function formatPhotoDateLabel(dateVal) {
  const d = new Date(dateVal);
  const now = new Date();
  const isToday =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  return isToday ? 'Hari ini' : `${d.getDate()} ${MONTHS_ID[d.getMonth()]}`;
}

// Konfigurasi penyimpanan upload foto galeri ke folder uploads/
const storage = multer.diskStorage({
  destination: (_, __, cb) => cb(null, uploadDir),
  filename: (_, file, cb) => {
    const ext = path.extname(file.originalname) || '.jpg';
    cb(null, `${Date.now()}-${Math.round(Math.random() * 1e6)}${ext}`);
  },
});
const upload = multer({ storage, limits: { fileSize: 5 * 1024 * 1024 } });

function signToken(user) {
  return jwt.sign(
    { id: user.id, name: user.name, email: user.email },
    process.env.JWT_SECRET,
    { expiresIn: '7d' }
  );
}

// ================= CEK KONEKSI SERVER & MYSQL =================
app.get('/api/health', async (_, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ ok: true, message: 'MyPetCare API & MySQL terhubung' });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

// ================= AUTH (DAFTAR & MASUK) =================
app.post('/api/auth/register', async (req, res) => {
  try {
    const { name, email, password } = req.body;
    if (!name || !email || !password || password.length < 8) {
      return res.status(400).json({
        message: 'Nama, email, dan kata sandi minimal 8 karakter wajib diisi.',
      });
    }

    const [existing] = await pool.query(
      'SELECT id FROM users WHERE email = ?',
      [email.trim()]
    );
    if (existing.length > 0) {
      return res.status(409).json({ message: 'Email sudah terdaftar.' });
    }

    const hash = await bcrypt.hash(password, 10);
    const [result] = await pool.query(
      'INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)',
      [name.trim(), email.trim(), hash]
    );

    const user = { id: result.insertId, name: name.trim(), email: email.trim() };
    res.status(201).json({ token: signToken(user), user });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    const [rows] = await pool.query(
      'SELECT * FROM users WHERE email = ?',
      [(email || '').trim()]
    );
    if (rows.length === 0) {
      return res.status(401).json({ message: 'Email atau kata sandi salah.' });
    }

    const userRow = rows[0];
    const match = await bcrypt.compare(password || '', userRow.password_hash);
    if (!match) {
      return res.status(401).json({ message: 'Email atau kata sandi salah.' });
    }

    const user = { id: userRow.id, name: userRow.name, email: userRow.email };
    res.json({ token: signToken(user), user });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ================= HEWAN PELIHARAAN (PETS) =================
app.get('/api/pets', auth, async (req, res) => {
  try {
    const [pets] = await pool.query(
      `SELECT id, name, species, breed, icon_key,
              DATE_FORMAT(birth_date, '%Y-%m-%d') AS birthDate,
              DATE_FORMAT(care_date, '%Y-%m-%d') AS careDate,
              is_sterilized, target_weight
       FROM pets
       WHERE user_id = ?
       ORDER BY id ASC`,
      [req.user.id]
    );

    const fullPets = await Promise.all(
      pets.map(async (p) => {
        const [weights] = await pool.query(
          `SELECT id, CAST(kg AS DOUBLE) AS kg, recorded_at
           FROM (
             SELECT id, kg, recorded_at
             FROM weight_records
             WHERE pet_id = ?
             ORDER BY recorded_at DESC
             LIMIT 7
           ) sub
           ORDER BY recorded_at ASC`,
          [p.id]
        );

        const [reminders] = await pool.query(
          `SELECT id, title, detail,
                  TIME_FORMAT(reminder_time, '%H:%i') AS time,
                  type, is_done AS isDone
           FROM reminders
           WHERE pet_id = ?
           ORDER BY id DESC`,
          [p.id]
        );

        const [events] = await pool.query(
          `SELECT id, DAY(event_date) AS day,
                  DATE_FORMAT(event_date, '%Y-%m-%d') AS eventDate,
                  title, TIME_FORMAT(event_time, '%H:%i') AS time, type
           FROM calendar_events
           WHERE pet_id = ?
             AND MONTH(event_date) = MONTH(CURDATE())
             AND YEAR(event_date) = YEAR(CURDATE())
           ORDER BY event_date ASC`,
          [p.id]
        );

        const [photos] = await pool.query(
          `SELECT id, title, tag, image_url AS imageUrl,
                  bg_color AS bgColor, icon_key AS iconKey, captured_at
           FROM activity_photos
           WHERE pet_id = ?
           ORDER BY id DESC`,
          [p.id]
        );

        return {
          id: String(p.id),
          name: p.name,
          species: p.species,
          breed: p.breed,
          iconKey: p.icon_key,
          birthDate: p.birthDate,
          careDate: p.careDate,
          isSterilized: Boolean(p.is_sterilized),
          targetWeight: p.target_weight,
          weights: weights.map((w) => ({
            label: formatMonthLabel(w.recorded_at),
            kg: w.kg,
          })),
          reminders: reminders.map((r) => ({
            ...r,
            id: String(r.id),
            isDone: Boolean(r.isDone),
          })),
          events,
          photos: photos.map((ph) => ({
            id: String(ph.id),
            title: ph.title,
            tag: ph.tag,
            dateLabel: formatPhotoDateLabel(ph.captured_at),
            imageUrl: ph.imageUrl,
            bgColor: ph.bgColor,
            iconKey: ph.iconKey,
          })),
        };
      })
    );

    res.json(fullPets);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.post('/api/pets', auth, async (req, res) => {
  try {
    const {
      name,
      species,
      breed,
      iconKey,
      birthDate,
      careDate,
      isSterilized,
      targetWeight,
    } = req.body;

    const [result] = await pool.query(
      `INSERT INTO pets (user_id, name, species, breed, icon_key, birth_date, care_date, is_sterilized, target_weight)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        req.user.id,
        name,
        species,
        breed || '',
        iconKey || 'pets',
        birthDate.slice(0, 10),
        careDate.slice(0, 10),
        isSterilized ? 1 : 0,
        targetWeight || '-',
      ]
    );
    res.status(201).json({ id: String(result.insertId) });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.put('/api/pets/:id', auth, async (req, res) => {
  try {
    const { name, species, breed, iconKey, birthDate, careDate, isSterilized } =
      req.body;

    await pool.query(
      `UPDATE pets
       SET name=?, species=?, breed=?, icon_key=?, birth_date=?, care_date=?, is_sterilized=?
       WHERE id=? AND user_id=?`,
      [
        name,
        species,
        breed || '',
        iconKey || 'pets',
        birthDate.slice(0, 10),
        careDate.slice(0, 10),
        isSterilized ? 1 : 0,
        req.params.id,
        req.user.id,
      ]
    );
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ================= BERAT BADAN =================
app.post('/api/pets/:petId/weights', auth, async (req, res) => {
  try {
    const { kg } = req.body;
    const now = new Date();
    const [result] = await pool.query(
      'INSERT INTO weight_records (pet_id, kg, recorded_at) VALUES (?, ?, ?)',
      [req.params.petId, kg, now]
    );
    res.status(201).json({
      id: result.insertId,
      label: formatMonthLabel(now),
      kg: Number(kg),
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ================= PENGINGAT PERAWATAN =================
app.post('/api/pets/:petId/reminders', auth, async (req, res) => {
  try {
    const { title, detail, time, type, syncToCalendar } = req.body;
    const timeFormatted = time.length === 5 ? `${time}:00` : time;

    const [result] = await pool.query(
      `INSERT INTO reminders (pet_id, title, detail, reminder_time, type, sync_to_calendar)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        req.params.petId,
        title,
        detail || 'Jadwal Rutin',
        timeFormatted,
        type || 'medicine',
        syncToCalendar ? 1 : 0,
      ]
    );

    res.status(201).json({
      id: String(result.insertId),
      title,
      detail: detail || 'Jadwal Rutin',
      time: time.slice(0, 5),
      type: type || 'medicine',
      isDone: false,
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.patch('/api/reminders/:id/toggle', auth, async (req, res) => {
  try {
    await pool.query(
      `UPDATE reminders r
       JOIN pets p ON r.pet_id = p.id
       SET r.is_done = NOT r.is_done
       WHERE r.id = ? AND p.user_id = ?`,
      [req.params.id, req.user.id]
    );
    const [rows] = await pool.query(
      'SELECT is_done AS isDone FROM reminders WHERE id = ?',
      [req.params.id]
    );
    res.json({ isDone: Boolean(rows[0]?.isDone) });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ================= KALENDER PERAWATAN =================
app.post('/api/pets/:petId/events', auth, async (req, res) => {
  try {
    const { day, title, time, type, syncToCalendar } = req.body;
    const now = new Date();
    const yyyy = now.getFullYear();
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const dd = String(day).padStart(2, '0');
    const eventDate = `${yyyy}-${mm}-${dd}`;
    const timeFormatted = time.length === 5 ? `${time}:00` : time;

    const [result] = await pool.query(
      `INSERT INTO calendar_events (pet_id, event_date, title, event_time, type, sync_to_calendar)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        req.params.petId,
        eventDate,
        title,
        timeFormatted,
        type || 'health',
        syncToCalendar ? 1 : 0,
      ]
    );

    res.status(201).json({
      id: result.insertId,
      day: Number(day),
      title,
      time: time.slice(0, 5),
      type: type || 'health',
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

// ================= GALERI FOTO AKTIVITAS =================
app.post('/api/pets/:petId/photos', auth, upload.single('photo'), async (req, res) => {
  try {
    const { title, tag, iconKey } = req.body;
    const imageUrl = req.file ? `/uploads/${req.file.filename}` : null;
    const now = req.body.capturedAt ? new Date(req.body.capturedAt) : new Date();

    const [result] = await pool.query(
      `INSERT INTO activity_photos (pet_id, title, tag, image_url, icon_key, captured_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        req.params.petId,
        title || 'Aktivitas Baru',
        tag || 'Aktivitas',
        imageUrl,
        iconKey || 'photo_camera',
        now,
      ]
    );

    res.status(201).json({
      id: String(result.insertId),
      title: title || 'Aktivitas Baru',
      tag: tag || 'Aktivitas',
      dateLabel: formatPhotoDateLabel(now),
      capturedAt: now.toISOString(),
      imageUrl,
      bgColor: '0xFFFEF08A',
      iconKey: iconKey || 'photo_camera',
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.patch('/api/photos/:id', auth, async (req, res) => {
  try {
    const { title, tag, capturedAt } = req.body;
    const date = capturedAt ? new Date(capturedAt) : new Date();
    if (!title || !tag || Number.isNaN(date.getTime())) {
      return res.status(400).json({ message: 'Judul, kategori, dan tanggal foto wajib valid.' });
    }

    const [result] = await pool.query(
      'UPDATE activity_photos ph JOIN pets p ON ph.pet_id = p.id SET ph.title = ?, ph.tag = ?, ph.captured_at = ? WHERE ph.id = ? AND p.user_id = ?',
      [title.trim(), tag.trim(), date, req.params.id, req.user.id]
    );
    if (result.affectedRows === 0) {
      return res.status(404).json({ message: 'Foto tidak ditemukan.' });
    }

    const [rows] = await pool.query(
      'SELECT ph.id, ph.title, ph.tag, ph.image_url AS imageUrl, ph.bg_color AS bgColor, ph.icon_key AS iconKey, ph.captured_at FROM activity_photos ph JOIN pets p ON ph.pet_id = p.id WHERE ph.id = ? AND p.user_id = ?',
      [req.params.id, req.user.id]
    );
    const photo = rows[0];
    res.json({
      id: String(photo.id),
      title: photo.title,
      tag: photo.tag,
      dateLabel: formatPhotoDateLabel(photo.captured_at),
      capturedAt: new Date(photo.captured_at).toISOString(),
      imageUrl: photo.imageUrl,
      bgColor: photo.bgColor,
      iconKey: photo.iconKey,
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

app.delete('/api/photos/:id', auth, async (req, res) => {
  try {
    const [photos] = await pool.query(
      'SELECT ph.image_url AS imageUrl FROM activity_photos ph JOIN pets p ON ph.pet_id = p.id WHERE ph.id = ? AND p.user_id = ?',
      [req.params.id, req.user.id]
    );
    if (photos.length === 0) {
      return res.status(404).json({ message: 'Foto tidak ditemukan.' });
    }

    await pool.query(
      'DELETE ph FROM activity_photos ph JOIN pets p ON ph.pet_id = p.id WHERE ph.id = ? AND p.user_id = ?',
      [req.params.id, req.user.id]
    );
    const imageUrl = photos[0].imageUrl;
    if (imageUrl && imageUrl.startsWith('/uploads/')) {
      try {
        fs.unlinkSync(path.join(uploadDir, path.basename(imageUrl)));
      } catch (_) {}
    }
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});
// ================= KLINIK DOKTER HEWAN =================
app.get('/api/clinics', async (_, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT id, name, address, open_status AS openStatus,
              CAST(rating AS DOUBLE) AS rating,
              CAST(lat_offset AS DOUBLE) AS latOffset,
              CAST(lng_offset AS DOUBLE) AS lngOffset
       FROM vet_clinics`
    );
    res.json(rows.map((c) => ({ ...c, id: String(c.id) })));
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
});

const port = Number(process.env.PORT || 3000);
app.listen(port, '0.0.0.0', () => {
  console.log(`MyPetCare API berjalan di http://localhost:${port}`);
});