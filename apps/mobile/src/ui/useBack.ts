import { useEffect } from 'react';
import { BackHandler } from 'react-native';

/** Android Back goes back inside the app while `active`; otherwise Android's default (leave the app). */
export function useBack(active: boolean, handler: () => void) {
  useEffect(() => {
    if (!active) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { handler(); return true; });
    return () => sub.remove();
  }, [active, handler]);
}
