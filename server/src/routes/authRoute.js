const { Router } = require('express');
const { warmUp, login, setPassword, loginWithGoogle, refresh, logout } = require('../controllers/authController');

const router = Router();

router.get('/warmup', warmUp);
router.post('/login', login);
router.post('/set-password', setPassword);
router.post('/google', loginWithGoogle);
router.post('/refresh', refresh);
router.post('/logout', logout);

module.exports = router;
