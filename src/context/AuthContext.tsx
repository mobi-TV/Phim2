'use client';

import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import {
  User,
  onAuthStateChanged,
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  updateProfile,
  sendPasswordResetEmail,
  signOut,
} from 'firebase/auth';
import { doc, getDoc, setDoc, updateDoc, serverTimestamp } from 'firebase/firestore';
import { auth, db, googleProvider } from '@/lib/firebase';
import { handleFirestoreError, OperationType } from '@/lib/firestoreErrors';

interface AuthContextValue {
  user: User | null;
  authReady: boolean;
  signInWithGoogle: () => Promise<User>;
  signInWithEmail: (email: string, password: string) => Promise<User>;
  signUpWithEmail: (email: string, password: string, displayName?: string) => Promise<User>;
  resetPassword: (email: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue>({
  user: null,
  authReady: false,
  signInWithGoogle: async () => {
    throw new Error('AuthProvider not mounted');
  },
  signInWithEmail: async () => {
    throw new Error('AuthProvider not mounted');
  },
  signUpWithEmail: async () => {
    throw new Error('AuthProvider not mounted');
  },
  resetPassword: async () => {
    throw new Error('AuthProvider not mounted');
  },
  logout: async () => {},
});

async function syncUserProfileToFirestore(firebaseUser: User) {
  // Only write profile when email is verified (matches hardened firestore.rules)
  if (!firebaseUser.emailVerified || !firebaseUser.email) return;

  const uid = firebaseUser.uid.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
  if (!uid || uid !== firebaseUser.uid) return;

  const profilePath = `users/${uid}`;
  const userRef = doc(db, 'users', uid);

  const safeDisplayName = (
    firebaseUser.displayName ||
    firebaseUser.email.split('@')[0] ||
    'Thành viên Núi Phim'
  )
    .trim()
    .slice(0, 100);
  const safePhoto = (firebaseUser.photoURL || '').trim().slice(0, 500);
  const safeEmail = firebaseUser.email.trim().slice(0, 254);

  try {
    const snap = await getDoc(userRef);
    if (!snap.exists()) {
      await setDoc(userRef, {
        uid,
        email: safeEmail,
        displayName: safeDisplayName,
        ...(safePhoto ? { photoURL: safePhoto } : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const existingData = snap.data();
      const needsUpdate =
        existingData.displayName !== safeDisplayName ||
        (safePhoto && existingData.photoURL !== safePhoto);
      if (needsUpdate) {
        await updateDoc(userRef, {
          displayName: safeDisplayName,
          ...(safePhoto ? { photoURL: safePhoto } : {}),
          updatedAt: serverTimestamp(),
        });
      }
    }
  } catch (error) {
    try {
      handleFirestoreError(error, OperationType.WRITE, profilePath);
    } catch {
      // Logged with structured context; keep UI responsive during transient sync failures
    }
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
      if (firebaseUser) {
        void syncUserProfileToFirestore(firebaseUser);
      }
    });
    return () => unsubscribe();
  }, []);

  const signInWithGoogle = useCallback(async () => {
    const cred = await signInWithPopup(auth, googleProvider);
    await syncUserProfileToFirestore(cred.user);
    return cred.user;
  }, []);

  const signInWithEmail = useCallback(async (email: string, password: string) => {
    const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
    await syncUserProfileToFirestore(cred.user);
    return cred.user;
  }, []);

  const signUpWithEmail = useCallback(
    async (email: string, password: string, displayName?: string) => {
      const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
      if (displayName && displayName.trim()) {
        await updateProfile(cred.user, { displayName: displayName.trim().slice(0, 100) });
      }
      await syncUserProfileToFirestore(cred.user);
      return cred.user;
    },
    []
  );

  const resetPassword = useCallback(async (email: string) => {
    await sendPasswordResetEmail(auth, email.trim());
  }, []);

  const logout = useCallback(async () => {
    await signOut(auth);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        authReady,
        signInWithGoogle,
        signInWithEmail,
        signUpWithEmail,
        resetPassword,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
