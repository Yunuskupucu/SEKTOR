import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { FaGithub, FaLinkedin, FaSearch } from 'react-icons/fa';
import Header from '@/components/layout/Header/Header';
import axiosInstance from '@/services/api/axios';
import defaultAvatar from '@/assets/avatar.png';
import { useTheme } from '@/hooks/useTheme';
import styles from './Mentors.module.scss';

// Profildeki bağlantıyı güvenli bir http(s) adresine çevirir; çevrilemiyorsa gösterilmez.
const toUrl = (value, base) => {
  const v = String(value || '').trim();
  if (!v) return null;
  if (/^https?:\/\//i.test(v)) return v;
  if (/^[\w.-]+\.[a-z]{2,}(\/\S*)?$/i.test(v)) return `https://${v}`;
  if (/^[\w-]+$/.test(v)) return `${base}${v}`;
  return null;
};

const Mentors = () => {
  const { theme } = useTheme();
  const themeClass = theme === 'dark' ? styles.dark : '';
  const [alan, setAlan] = useState('');
  const [mentors, setMentors] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    let iptal = false;
    const t = setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await axiosInstance.get('/mentors', { params: alan.trim() ? { alan: alan.trim() } : {} });
        if (!iptal) setMentors(res.data.items || []);
      } catch (err) {
        if (!iptal) setError(err.response?.data?.message || 'Mentor listesi alınamadı.');
      } finally {
        if (!iptal) setLoading(false);
      }
    }, 300);
    return () => {
      iptal = true;
      clearTimeout(t);
    };
  }, [alan]);

  return (
    <>
      <Header />
      <main className={`${styles.page} ${themeClass}`}>
        <div className={styles.head}>
          <h1 className={styles.title}>Mentorlar</h1>
          <p className={styles.subtitle}>
            Deneyimini paylaşmak isteyen geliştiriciler. Uzmanlık alanına göre ara, profil
            bağlantılarından ulaş.
          </p>
          <label className={`${styles.search} ${themeClass}`}>
            <FaSearch aria-hidden="true" />
            <input
              type="search"
              value={alan}
              onChange={(e) => setAlan(e.target.value)}
              placeholder="Alan ara: React, DevOps, SQL…"
              aria-label="Uzmanlık alanına göre ara"
              maxLength={40}
            />
          </label>
        </div>

        {error && <p className={styles.message}>{error}</p>}

        {!error && !loading && mentors.length === 0 && (
          <div className={`${styles.empty} ${themeClass}`}>
            {alan.trim() ? (
              <p>“{alan.trim()}” alanında mentor bulunamadı.</p>
            ) : (
              <p>Henüz mentor olarak listelenen kimse yok.</p>
            )}
            <Link to="/profile">Profilinden mentor olarak listelenebilirsin.</Link>
          </div>
        )}

        <ul className={styles.grid} aria-busy={loading}>
          {mentors.map((m) => {
            const github = toUrl(m.github, 'https://github.com/');
            const linkedin = toUrl(m.linkedin, 'https://www.linkedin.com/in/');
            const alanlar = (m.mentor_expertise || '').split(',').map((x) => x.trim()).filter(Boolean);
            return (
              <li key={m.id} className={`${styles.card} ${themeClass}`}>
                <div className={styles.cardHead}>
                  <img
                    className={styles.avatar}
                    src={m.profile_picture_url || defaultAvatar}
                    alt=""
                    onError={(e) => { e.currentTarget.src = defaultAvatar; }}
                  />
                  <h2 className={styles.name}>{m.fullname}</h2>
                </div>
                {alanlar.length > 0 && (
                  <div className={styles.tags}>
                    {alanlar.map((a) => (
                      <button key={a} type="button" className={`${styles.tag} ${themeClass}`} onClick={() => setAlan(a)}>
                        {a}
                      </button>
                    ))}
                  </div>
                )}
                {m.bio && <p className={styles.bio}>{m.bio}</p>}
                {(github || linkedin) && (
                  <div className={styles.links}>
                    {github && (
                      <a href={github} target="_blank" rel="noopener noreferrer">
                        <FaGithub aria-hidden="true" /> GitHub
                      </a>
                    )}
                    {linkedin && (
                      <a href={linkedin} target="_blank" rel="noopener noreferrer">
                        <FaLinkedin aria-hidden="true" /> LinkedIn
                      </a>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </main>
    </>
  );
};

export default Mentors;
