import bcrypt from 'bcryptjs';
import User from '../models/user.model.js';
import { generateToken } from '../lib/utils.js';
import cloudinary from '../lib/cloudinary.js';
import { uploadBufferToCloudinary } from '../lib/uploadToCloudinary.js';
import { reviewImage, reviewText } from '../lib/moderation.js';
import { normalizeExpertise, publicProfileText } from '../lib/mentor.js';

export const register = async (req, res, next) => {
  const { fullname, email, password } = req.body;

  try {
    if (!fullname || !email || !password) {
      return res.status(400).json({ message: 'Tüm alanları doldurunuz' });
    }

    if (password.length < 6 || password.length > 20) {
      return res.status(400).json({ message: 'Şifre 6-20 karakter arasında olmalıdır' });
    }

    const existingUser = await User.findOne({ where: { email } });
    if (existingUser) {
      return res.status(400).json({ message: 'Email kullanılmaktadır' });
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    const newUser = await User.create({
      fullname,
      email,
      password: hashedPassword,
      profile_picture_url: null,
      github: null,
      linkedin: null,
      bio: null,
    });

    generateToken(newUser.id, res);

    res.status(201).json({
      id: newUser.id,
      fullname: newUser.fullname,
      email: newUser.email,
      profile_picture_url: newUser.profile_picture_url,
    });
  } catch (error) {
    return next(error);
  }
};

export const login = async (req, res, next) => {
  const { email, password } = req.body;

  try {
    if (!email || !password) {
      return res.status(400).json({ message: 'Email ve şifre gereklidir' });
    }

    const user = await User.findOne({ where: { email } });
    if (!user) {
      return res.status(400).json({ message: 'Kullanıcı bulunamadı' });
    }

    const isPasswordCorrect = await bcrypt.compare(password, user.password);
    if (!isPasswordCorrect) {
      return res.status(400).json({ message: 'Hatalı şifre' });
    }

    generateToken(user.id, res);

    res.status(200).json({
      id: user.id,
      fullname: user.fullname,
      email: user.email,
      profile_picture_url: user.profile_picture_url,
    });
  } catch (error) {
    return next(error);
  }
};

export const logout = (req, res) => {
  res.clearCookie('jwt', { httpOnly: true, path: '/', sameSite: 'lax', secure: false });

  res.clearCookie('jwt', { httpOnly: true, path: '/', sameSite: 'none', secure: true });

  res.set('Cache-Control', 'no-store');
  return res.status(200).json({ message: 'Çıkış yapıldı' });
};

export const updateProfile = async (req, res, next) => {
  try {
    const { fullname, email, github, linkedin, bio } = req.body;
    const id = req.user.id;

    const current = await User.findByPk(id, { attributes: ['id', 'bio', 'is_mentor', 'mentor_expertise'] });
    if (!current) {
      return res.status(404).json({ message: 'Kullanıcı bulunamadı' });
    }

    // E-mentorluk: alanlar gönderilmezse mevcut değer korunur.
    const is_mentor = req.body.is_mentor === undefined ? current.is_mentor : req.body.is_mentor === true || req.body.is_mentor === 'true';
    const mentor_expertise = req.body.mentor_expertise === undefined ? current.mentor_expertise : normalizeExpertise(req.body.mentor_expertise);
    if (is_mentor && !mentor_expertise) {
      return res.status(400).json({ message: 'Mentor olarak listelenmek için en az bir uzmanlık alanı yazın.' });
    }

    // Tanıtım metni ve uzmanlık alanları mentor listesinde herkese görünür: değiştiyse denetlenir.
    const nextBio = bio === undefined ? current.bio : bio;
    const changed = (nextBio || '') !== (current.bio || '') || (mentor_expertise || '') !== (current.mentor_expertise || '');
    if (changed) {
      const review = await reviewText(publicProfileText({ bio: nextBio, mentor_expertise }));
      if (review.removed) {
        return res.status(400).json({ message: 'Profil metni topluluk kurallarına uygun olmadığı için kaydedilmedi.' });
      }
    }

    await User.update(
      { fullname, email, github, linkedin, bio, is_mentor, mentor_expertise },
      { where: { id } }
    );

    const updatedUser = await User.findByPk(id, {
      attributes: ['fullname', 'email', 'github', 'linkedin', 'bio', 'profile_picture_url', 'is_mentor', 'mentor_expertise'],
    });

    res.status(200).json(updatedUser);
  } catch (error) {
    return next(error);
  }
};

export const updateAvatar = async (req, res, next) => {
  try {
    const file = req.file;
    const id = req.user.id;

    if (!file) {
      return res.status(400).json({ message: 'Dosya yüklenmedi' });
    }
    if (!file.buffer) {
      // memoryStorage devreye girmemişse 
      return res
        .status(400)
        .json({ message: 'Sunucu dosyayı belleğe alamadı (multer memoryStorage gerekli)' });
    }
    if (!/^image\//.test(file.mimetype)) {
      return res.status(400).json({ message: 'Sadece görsel yükleyebilirsiniz.' });
    }

    // Profil fotoğrafı da moderasyondan geçer; engellenirse yüklenmez.
    const review = await reviewImage(file);
    if (review.removed) {
      console.warn(`Profil fotoğrafı engellendi: kullanıcı ${id}, kategori ${review.category}`);
      return res.status(400).json({ message: 'Bu görsel topluluk kurallarına uygun olmadığı için yüklenmedi.' });
    }

    // Buffer → Cloudinary
    const uploadResponse = await uploadBufferToCloudinary(file.buffer, file.originalname, {
      folder: `profile_pictures/${id}`,
      forceImage: true,
      eager: [{ width: 500, height: 500, crop: 'limit' }],
    });

    if (!uploadResponse.secure_url) {
      return res.status(500).json({ message: 'Resim yüklenemedi' });
    }

    const [updatedRows] = await User.update(
      { profile_picture_url: uploadResponse.secure_url },
      { where: { id } }
    );

    if (updatedRows === 0) {
      return res.status(404).json({ message: 'Kullanıcı bulunamadı' });
    }

    res.status(200).json({ avatar: uploadResponse.secure_url });
  } catch (error) {
    return next(error);
  }
};

export const getProfile = async (req, res, next) => {
  try {
    const id = req.user.id;

    const user = await User.findByPk(id, {
      attributes: [
        'id',
        'fullname',
        'email',
        'profile_picture_url',
        'github',
        'linkedin',
        'bio',
        'is_mentor',
        'mentor_expertise',
        ['created_at', 'createdAt'], // Sequelize'de alias kullanımı
      ],
    });

    if (!user) {
      return res.status(404).json({ message: 'Kullanıcı bulunamadı' });
    }

    
    const formattedUser = {
      ...user.toJSON(),
      createdAt: user.createdAt ? new Date(user.createdAt).toISOString() : null, 
    };

    res.status(200).json(formattedUser); 
  } catch (error) {
    return next(error);
  }
};

export const checkAuth = (req, res, next) => {
  try {
    res.status(200).json(req.user);
  } catch (error) {
    return next(error);
  }
};

export const getPublicProfileById = async (req, res, next) => {
  try {
    const { id } = req.params;

    const user = await User.findByPk(id, {
      attributes: [
        'id',
        'fullname',
        'email',
        'profile_picture_url',
        'github',
        'linkedin',
        'bio',
        'created_at',
      ],
    });

    if (!user) {
      return res.status(404).json({ message: 'Kullanıcı bulunamadı' });
    }

    return res.status(200).json({
      success: true,
      data: {
        id: user.id,
        fullname: user.fullname,
        email: user.email,
        profile_picture_url: user.profile_picture_url,
        github: user.github,
        linkedin: user.linkedin,
        bio: user.bio,
        createdAt: user.created_at ? new Date(user.created_at).toISOString() : null,
      },
    });
  } catch (error) {
    return next(error);
  }
};
