'use client';

import { useState, useEffect, useCallback } from 'react';
import {
  collection,
  query,
  where,
  limit,
  getDocs,
  doc,
  setDoc,
  deleteDoc,
  serverTimestamp,
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { handleFirestoreError, OperationType } from '@/lib/firestoreErrors';
import { useAuth } from '@/context/AuthContext';

export interface MyListItem {
  slug: string;
  name: string;
  origin_name?: string;
  poster_url: string;
  thumb_url: string;
  quality?: string;
  lang?: string;
  episode_current?: string;
  year?: number;
  addedAt: number;
}

function dedupeBySlug<T extends { slug?: string }>(items: unknown): T[] {
  if (!Array.isArray(items)) return [];
  const seen = new Set<string>();
  return items.filter((item): item is T => {
    const slug = typeof item?.slug === 'string' ? item.slug.trim() : '';
    if (!slug || seen.has(slug)) return false;
    seen.add(slug);
    return true;
  });
}

function sanitizeDocId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 128);
}

export function useMyList() {
  const { user, authReady } = useAuth();

  const [list, setList] = useState<MyListItem[]>([]);
  const [isLoaded, setIsLoaded] = useState(false);

  // Load initial localStorage list
  useEffect(() => {
    try {
      const item = window.localStorage.getItem('lphim_mylist');
      if (item) {
        setList(dedupeBySlug<MyListItem>(JSON.parse(item)));
      }
    } catch (e) {
      console.error(e);
    } finally {
      setIsLoaded(true);
    }
  }, []);

  // Sync cloud bookmarks from Firestore once authenticated (one-time bounded getDocs)
  const uid = user?.uid;
  useEffect(() => {
    if (!authReady || !uid) return;
    let cancelled = false;
    const bookmarksPath = `users/${uid}/bookmarks`;

    const fetchCloudBookmarks = async () => {
      try {
        const q = query(
          collection(db, 'users', uid, 'bookmarks'),
          where('userId', '==', uid),
          limit(100)
        );
        const snap = await getDocs(q);
        if (cancelled) return;
        const cloudItems: MyListItem[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            slug: data.slug || d.id,
            name: data.name || '',
            origin_name: data.originName || '',
            poster_url: data.posterUrl || '',
            thumb_url: data.thumbUrl || '',
            quality: data.quality || '',
            lang: data.lang || '',
            episode_current: data.episodeCurrent || '',
            year: typeof data.year === 'number' ? data.year : 0,
            addedAt: data.createdAt?.toMillis ? data.createdAt.toMillis() : Date.now(),
          };
        });
        if (cloudItems.length > 0) {
          setList((prev) => {
            const merged = dedupeBySlug<MyListItem>([...cloudItems, ...prev]);
            try {
              window.localStorage.setItem('lphim_mylist', JSON.stringify(merged));
            } catch {}
            return merged;
          });
        }
      } catch (err) {
        try {
          handleFirestoreError(err, OperationType.LIST, bookmarksPath);
        } catch {}
      }
    };

    void fetchCloudBookmarks();
    return () => {
      cancelled = true;
    };
  }, [authReady, uid]);

  const isInMyList = useCallback(
    (slug: string) => {
      return list.some((item) => item.slug === slug);
    },
    [list]
  );

  const toggleMyList = useCallback(
    (movie: Omit<MyListItem, 'addedAt'>) => {
      let wasRemoved = false;
      setList((prev) => {
        const exists = prev.some((item) => item.slug === movie.slug);
        wasRemoved = exists;
        let updated: MyListItem[] = [];
        if (exists) {
          updated = prev.filter((item) => item.slug !== movie.slug);
        } else {
          const newItem: MyListItem = { ...movie, addedAt: Date.now() };
          updated = [newItem, ...prev];
        }
        try {
          window.localStorage.setItem('lphim_mylist', JSON.stringify(updated));
        } catch (e) {
          console.error(e);
        }
        return updated;
      });

      // Mirror mutation to Firestore when signed in with verified account
      if (user?.uid && user.emailVerified) {
        const safeSlug = sanitizeDocId(movie.slug || '');
        if (!safeSlug) return;
        const docPath = `users/${user.uid}/bookmarks/${safeSlug}`;
        const ref = doc(db, 'users', user.uid, 'bookmarks', safeSlug);
        if (wasRemoved) {
          deleteDoc(ref).catch((err) => {
            try {
              handleFirestoreError(err, OperationType.DELETE, docPath);
            } catch {}
          });
        } else {
          setDoc(ref, {
            userId: user.uid,
            slug: safeSlug,
            name: (movie.name || 'Phim').trim().slice(0, 200),
            originName: (movie.origin_name || '').trim().slice(0, 200),
            posterUrl: (movie.poster_url || '').trim().slice(0, 500),
            thumbUrl: (movie.thumb_url || '').trim().slice(0, 500),
            quality: (movie.quality || '').trim().slice(0, 40),
            lang: (movie.lang || '').trim().slice(0, 60),
            episodeCurrent: (movie.episode_current || '').trim().slice(0, 60),
            year: typeof movie.year === 'number' && movie.year >= 0 && movie.year <= 2100 ? movie.year : 0,
            createdAt: serverTimestamp(),
          }).catch((err) => {
            try {
              handleFirestoreError(err, OperationType.CREATE, docPath);
            } catch {}
          });
        }
      }
    },
    [user]
  );

  return { list, isLoaded, isInMyList, toggleMyList };
}
