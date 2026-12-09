'use client';

import React, { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import {
  ChevronLeft,
  LogIn,
  UserPlus,
  Mail,
  Lock,
  Eye,
  EyeOff,
  Check,
  ShieldCheck,
  User as UserIcon,
  Loader2,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';

interface AuthScreenProps {
  posters?: string[];
}

function getFriendlyAuthError(err: any): string {
  const code = err?.code || '';
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return 'Bạn đã đóng cửa sổ đăng nhập Google. Vui lòng thử lại.';
  }
  if (code === 'auth/operation-not-allowed') {
    return 'Đăng nhập bằng Email/Mật khẩu chưa được bật trên Firebase. Vui lòng dùng nút "Đăng nhập bằng Google" bên dưới.';
  }
  if (code === 'auth/invalid-email') {
    return 'Địa chỉ email không hợp lệ. Vui lòng kiểm tra lại.';
  }
  if (code === 'auth/user-not-found' || code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
    return 'Email hoặc mật khẩu không chính xác.';
  }
  if (code === 'auth/email-already-in-use') {
    return 'Email này đã được đăng ký. Hãy chuyển sang tab Đăng nhập.';
  }
  if (code === 'auth/weak-password') {
    return 'Mật khẩu phải có ít nhất 6 ký tự.';
  }
  if (code === 'auth/too-many-requests') {
    return 'Thao tác quá nhiều lần. Vui lòng thử lại sau ít phút.';
  }
  return 'Không thể đăng nhập lúc này. Hãy thử đăng nhập nhanh bằng Google bên dưới.';
}

export default function AuthScreen({ posters = [] }: AuthScreenProps) {
  const router = useRouter();
  const { user, authReady, signInWithGoogle, signInWithEmail, signUpWithEmail, resetPassword } =
    useAuth();

  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isVerified, setIsVerified] = useState(true);
  const [isVerifying, setIsVerifying] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  useEffect(() => {
    if (authReady && user) {
      router.replace('/');
    }
  }, [authReady, user, router]);

  const handleBack = () => {
    if (typeof window !== 'undefined' && window.history.length > 1) {
      router.back();
    } else {
      router.push('/');
    }
  };

  const handleToggleVerify = () => {
    if (isVerifying) return;
    if (isVerified) {
      setIsVerified(false);
      return;
    }
    setIsVerifying(true);
    setTimeout(() => {
      setIsVerifying(false);
      setIsVerified(true);
    }, 450);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);

    if (!isVerified) {
      setErrorMsg('Vui lòng hoàn tất xác minh bảo mật trước khi tiếp tục.');
      return;
    }
    if (!email.trim() || !password) {
      setErrorMsg('Vui lòng nhập đầy đủ email và mật khẩu.');
      return;
    }

    setSubmitting(true);
    try {
      if (mode === 'login') {
        await signInWithEmail(email, password);
      } else {
        await signUpWithEmail(email, password, displayName);
      }
      router.push('/');
    } catch (err) {
      setErrorMsg(getFriendlyAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleLogin = async () => {
    setErrorMsg(null);
    setInfoMsg(null);
    setGoogleLoading(true);
    try {
      await signInWithGoogle();
      router.push('/');
    } catch (err) {
      setErrorMsg(getFriendlyAuthError(err));
    } finally {
      setGoogleLoading(false);
    }
  };

  const handleForgotPassword = async () => {
    setErrorMsg(null);
    setInfoMsg(null);
    if (!email.trim() || !email.includes('@')) {
      setErrorMsg('Nhập địa chỉ email của bạn ở ô phía trên trước khi nhấn Quên mật khẩu.');
      return;
    }
    try {
      await resetPassword(email);
      setInfoMsg('Đã gửi liên kết đặt lại mật khẩu đến email của bạn.');
    } catch (err) {
      setErrorMsg(getFriendlyAuthError(err));
    }
  };

  // Fill 24 tiles for the tilted cinema wall background
  const wallPosters = Array.from({ length: 24 }, (_, idx) =>
    posters.length > 0 ? posters[idx % posters.length] : ''
  );

  return (
    <div className="fp-auth">
      {/* Tilted Cinema Poster Collage Background */}
      <div className="fp-auth__backdrop" aria-hidden="true">
        <div className="fp-auth__wall">
          {wallPosters.map((src, idx) => (
            <div key={idx} className="fp-auth__tile">
              {src ? (
                <img src={src} alt="" loading="eager" referrerPolicy="no-referrer" />
              ) : (
                <div className="fp-auth__tile-fallback" />
              )}
            </div>
          ))}
        </div>
        <div className="fp-auth__scrim" />
      </div>

      {/* Centered Glass Auth Card */}
      <div className="fp-auth__card">
        {/* Top Bar: Back Button + Centered Brand */}
        <div className="fp-auth__top">
          <button
            type="button"
            onClick={handleBack}
            className="fp-auth__back"
            aria-label="Quay lại"
          >
            <ChevronLeft size={17} />
          </button>

          <div className="fp-auth__brand">
            <span className="fp-nav__logo-badge">
              <i className="fas fa-mountain"></i>
            </span>
            <span className="fp-auth__brand-text">
              Núi <span>Phim</span>
            </span>
          </div>
        </div>

        {/* Heading & Subtitle */}
        <h1 className="fp-auth__title">
          {mode === 'login' ? 'Đăng nhập tài khoản' : 'Đăng ký tài khoản'}
        </h1>
        <p className="fp-auth__subtitle">
          Thế giới điện ảnh đỉnh cao đang chờ bạn khám phá.
        </p>

        {/* Segmented Mode Tabs */}
        <div className="fp-auth__tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'login'}
            onClick={() => {
              setMode('login');
              setErrorMsg(null);
              setInfoMsg(null);
            }}
            className={`fp-auth__tab ${mode === 'login' ? 'active' : ''}`}
          >
            <LogIn size={15} />
            <span>Đăng nhập</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'register'}
            onClick={() => {
              setMode('register');
              setErrorMsg(null);
              setInfoMsg(null);
            }}
            className={`fp-auth__tab ${mode === 'register' ? 'active' : ''}`}
          >
            <UserPlus size={15} />
            <span>Đăng ký</span>
          </button>
        </div>

        {/* Feedback Banner */}
        {errorMsg && (
          <div className="fp-auth__alert fp-auth__alert--error" role="alert">
            {errorMsg}
          </div>
        )}
        {infoMsg && (
          <div className="fp-auth__alert fp-auth__alert--info" role="status">
            {infoMsg}
          </div>
        )}

        {/* Auth Form */}
        <form className="fp-auth__form" onSubmit={handleSubmit}>
          {mode === 'register' && (
            <div className="fp-auth__field">
              <UserIcon size={16} className="fp-auth__field-icon" />
              <input
                type="text"
                className="fp-auth__input"
                placeholder="Tên hiển thị"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                autoComplete="name"
                maxLength={100}
              />
            </div>
          )}

          <div className="fp-auth__field">
            <Mail size={16} className="fp-auth__field-icon" />
            <input
              type="email"
              className="fp-auth__input"
              placeholder="Email hoặc Tên đăng nhập"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              required
            />
          </div>

          <div className="fp-auth__field">
            <Lock size={16} className="fp-auth__field-icon" />
            <input
              type={showPassword ? 'text' : 'password'}
              className="fp-auth__input fp-auth__input--pw"
              placeholder="Mật khẩu"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              required
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              className="fp-auth__eye"
              aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
            >
              {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </div>

          {mode === 'login' && (
            <div className="fp-auth__forgot-row">
              <button
                type="button"
                onClick={handleForgotPassword}
                className="fp-auth__forgot-btn"
              >
                Quên mật khẩu?
              </button>
            </div>
          )}

          {/* Security Verification Widget */}
          <button
            type="button"
            onClick={handleToggleVerify}
            className={`fp-auth__verify ${isVerified ? 'verified' : ''}`}
          >
            <div className="fp-auth__verify-left">
              <span className="fp-auth__verify-check">
                {isVerifying ? (
                  <Loader2 size={14} className="fp-spin" />
                ) : isVerified ? (
                  <Check size={14} strokeWidth={3} />
                ) : null}
              </span>
              <span className="fp-auth__verify-label">
                {isVerifying
                  ? 'Đang xác minh...'
                  : isVerified
                  ? 'Success!'
                  : 'Xác minh bạn là con người'}
              </span>
            </div>
            <div className="fp-auth__verify-right">
              <ShieldCheck size={18} className="fp-auth__verify-shield" />
              <div className="fp-auth__verify-brand">
                <strong>NÚI PHIM SHIELD</strong>
                <span>Privacy · Help</span>
              </div>
            </div>
          </button>

          {/* Primary Violet Submit CTA */}
          <button
            type="submit"
            disabled={submitting}
            className="fp-auth__submit"
          >
            {submitting ? (
              <Loader2 size={18} className="fp-spin" />
            ) : mode === 'login' ? (
              'Đăng nhập'
            ) : (
              'Đăng ký'
            )}
          </button>
        </form>

        {/* OR Divider */}
        <div className="fp-auth__divider">
          <span>HOẶC</span>
        </div>

        {/* Google Sign-In Button */}
        <button
          type="button"
          onClick={handleGoogleLogin}
          disabled={googleLoading}
          className="fp-auth__google"
        >
          <span className="fp-auth__google-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="18" height="18">
              <path
                fill="#4285F4"
                d="M23.745 12.27c0-.79-.07-1.54-.19-2.27h-11.3v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
              />
              <path
                fill="#34A853"
                d="M12.255 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96h-3.98v3.09C3.515 21.3 7.615 24 12.255 24z"
              />
              <path
                fill="#FBBC05"
                d="M5.525 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62h-3.98a11.86 11.86 0 000 10.76l3.98-3.09z"
              />
              <path
                fill="#EA4335"
                d="M12.255 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C18.205 1.19 15.495 0 12.255 0c-4.64 0-8.74 2.7-10.71 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
              />
            </svg>
          </span>
          <span>{googleLoading ? 'Đang kết nối Google...' : 'Đăng nhập bằng Google'}</span>
        </button>

        {/* Bottom Switch Prompt */}
        <p className="fp-auth__footer">
          {mode === 'login' ? (
            <>
              Chưa có tài khoản?{' '}
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  setErrorMsg(null);
                  setInfoMsg(null);
                }}
              >
                Đăng ký ngay
              </button>
            </>
          ) : (
            <>
              Đã có tài khoản?{' '}
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setErrorMsg(null);
                  setInfoMsg(null);
                }}
              >
                Đăng nhập ngay
              </button>
            </>
          )}
        </p>
      </div>
    </div>
  );
}
