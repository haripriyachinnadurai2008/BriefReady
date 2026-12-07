import { useEffect, useState } from 'react';
import { api } from '../services/api';

export function useModeStatus() {
  const [modeInfo, setModeInfo] = useState({
    mode: 'rule_based',
    notice: 'AI unavailable, rule-based results only',
    groq_configured: false,
    model_name: 'openai/gpt-oss-120b',
  });

  useEffect(() => {
    let mounted = true;
    api
      .getMode()
      .then((res) => {
        if (mounted && res) setModeInfo(res);
      })
      .catch(() => {
        // Keep safe rule-based default if backend check fails
      });
    return () => {
      mounted = false;
    };
  }, []);

  return modeInfo;
}
