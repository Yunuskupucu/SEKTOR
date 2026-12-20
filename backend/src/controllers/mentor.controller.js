import { Op } from 'sequelize';
import User from '../models/user.model.js';

// Mentor listesinde gösterilen alanlar. E-posta bilerek yok: iletişim profil bağlantılarıyla.
export const MENTOR_ATTRIBUTES = ['id', 'fullname', 'profile_picture_url', 'bio', 'github', 'linkedin', 'mentor_expertise'];

/** GET /api/mentors?alan=react — mentor olarak listelenmeyi seçen kullanıcılar. */
export const getMentors = async (req, res, next) => {
  try {
    const alan = String(req.query.alan ?? '').trim().slice(0, 40);
    const where = { is_mentor: true };
    if (alan) where.mentor_expertise = { [Op.iLike]: `%${alan.replace(/[%_\\]/g, '\\$&')}%` };
    const items = await User.findAll({ where, attributes: MENTOR_ATTRIBUTES, order: [['fullname', 'ASC']], limit: 100 });
    return res.status(200).json({ items });
  } catch (error) {
    return next(error);
  }
};
