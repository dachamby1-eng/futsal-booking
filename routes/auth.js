const express = require('express');
const bcrypt = require('bcryptjs');
const pool = require('../config/db');
const router = express.Router();

// หน้า Login
router.get('/login', (req, res) => {
  res.render('auth/login', { 
    title: 'เข้าสู่ระบบ',
    user: req.session.user // ส่ง user ไปให้ navbar
  });
});
// หน้า Register
router.get('/register', (req, res) => {
  res.render('auth/register', { title: 'สมัครสมาชิก' });
});

// สมัครสมาชิก
router.post('/register', async (req, res) => {
  const { username, password, address, email, phone, line_id } = req.body;
  const hashedPassword = await bcrypt.hash(password, 10);

  try {
    const [result] = await pool.execute(
      'INSERT INTO customers (username, password, address, email, phone, line_id) VALUES (?, ?, ?, ?, ?, ?)',
      [username, hashedPassword, address, email, phone, line_id]
    );
    res.redirect('/login');
  } catch (err) {
    console.error(err);
    res.status(500).send('Error registering user');
  }
});

// เข้าสู่ระบบ
router.post('/login', async (req, res) => {
  const { username, password } = req.body;

  // ตรวจสอบ admin ก่อน
  let [admins] = await pool.execute('SELECT * FROM admins WHERE username = ?', [username]);
  if (admins.length > 0) {
    const admin = admins[0];
    if (await bcrypt.compare(password, admin.password)) {
      req.session.user = { id: admin.admin_id, role: 'admin' };
      return res.redirect('/admin/dashboard');
    }
  }

  // ตรวจสอบ customer
  let [customers] = await pool.execute('SELECT * FROM customers WHERE username = ?', [username]);
  if (customers.length > 0) {
    const customer = customers[0];
    if (await bcrypt.compare(password, customer.password)) {
      req.session.user = { id: customer.customer_id, role: 'customer' };
      return res.redirect('/customer/dashboard');
    }
  }

  res.status(401).send('Invalid credentials');
});

// Logout
router.get('/logout', (req, res) => {
  req.session.destroy();
  res.redirect('/login');
});

module.exports = router;