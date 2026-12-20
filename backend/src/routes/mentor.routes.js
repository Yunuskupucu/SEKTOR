import express from 'express';
import { protectRoute } from '../middleware/auth.middleware.js';
import { getMentors } from '../controllers/mentor.controller.js';

const router = express.Router();

router.get('/', protectRoute, getMentors);

export default router;
