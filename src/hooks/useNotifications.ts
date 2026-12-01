import { useEffect, useState } from 'react';
import {
  collection, query, where, orderBy, limit, onSnapshot,
  QuerySnapshot, DocumentData,
} from 'firebase/firestore';
import { db } from '../firebase';
import { Notification } from '../types';

const NEWEST = 50;

const toList = (snap: QuerySnapshot<DocumentData>) =>
  snap.docs.map(d => ({ id: d.id, ...d.data() } as Notification));

const newestFirst = (list: Notification[]) =>
  [...list]
    .sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''))
    .slice(0, NEWEST);

/**
 * The newest notifications addressed to this user or to everyone.
 *
 * The filter has to be in the query, not applied afterwards. Personal
 * notifications ("You now manage Cafe A") name a business, so reading the
 * whole collection let any signed-in account map other accounts to the
 * businesses they run. The rules now refuse a query that could return
 * someone else's notification, and they can only prove this one safe because
 * the filter is right there in it.
 *
 * Ordering by timestamp alongside the userId filter needs the composite index
 * in firestore.indexes.json. Until that index has finished building (or if it
 * was never deployed), Firestore answers failed-precondition. Rather than an
 * empty bell for those minutes, fall back to the same filter without the
 * ordering and sort here. It reads every matching document instead of 50, but
 * broadcasts are rare and each person only ever gets a handful of their own.
 */
export const useNotifications = (uid: string): Notification[] => {
  const [notifications, setNotifications] = useState<Notification[]>([]);

  useEffect(() => {
    const addressed = query(collection(db, 'notifications'), where('userId', 'in', ['all', uid]));
    const ordered = query(addressed, orderBy('timestamp', 'desc'), limit(NEWEST));

    let unsubscribe = onSnapshot(ordered, snap => setNotifications(toList(snap)), err => {
      if (err.code !== 'failed-precondition') {
        console.error('Notification snapshot error:', err);
        return;
      }
      unsubscribe = onSnapshot(
        addressed,
        snap => setNotifications(newestFirst(toList(snap))),
        fallbackErr => console.error('Notification snapshot error:', fallbackErr),
      );
    });

    return () => unsubscribe();
  }, [uid]);

  return notifications;
};
