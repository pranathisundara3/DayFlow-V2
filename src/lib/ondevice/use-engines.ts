'use client';

import { useCallback, useEffect, useState } from 'react';
import { getEngines } from './registry';
import type { OnDeviceEngines } from './types';

export function useOnDeviceEngines() {
  const [engines, setEngines] = useState<OnDeviceEngines | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async (force = true) => {
    setLoading(true);
    try { setEngines(await getEngines(force)); } finally { setLoading(false); }
  }, []);

  useEffect(() => { void refresh(false); }, [refresh]);

  return { engines, loading, refresh };
}
