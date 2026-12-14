import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  DEFAULT_ONBOARDING_STATE,
  loadOnboardingState,
  saveOnboardingState,
} from '../utils/onboarding';

const OnboardingContext = createContext(null);

export function OnboardingProvider({ children }) {
  const [state, setState] = useState(() => loadOnboardingState());

  useEffect(() => {
    saveOnboardingState(state);
  }, [state]);

  const dismissWelcome = useCallback(() => {
    setState((prev) => ({
      ...prev,
      welcomeDismissed: true,
    }));
  }, []);

  const startTour = useCallback((initialStep = 0) => {
    setState((prev) => ({
      ...prev,
      welcomeDismissed: true,
      tourActive: true,
      tourStep: Math.max(0, initialStep),
    }));
  }, []);

  const setTourStep = useCallback((nextStep) => {
    setState((prev) => ({
      ...prev,
      tourStep: Math.max(0, nextStep),
    }));
  }, []);

  const stopTour = useCallback((completed = false) => {
    setState((prev) => ({
      ...prev,
      welcomeDismissed: true,
      tourActive: false,
      tourStep: 0,
      tourCompleted: completed ? true : prev.tourCompleted,
    }));
  }, []);

  return (
    <OnboardingContext.Provider
      value={{
        ...state,
        dismissWelcome,
        startTour,
        setTourStep,
        stopTour,
      }}
    >
      {children}
    </OnboardingContext.Provider>
  );
}

export function useOnboarding() {
  const ctx = useContext(OnboardingContext);
  if (!ctx) {
    return {
      ...DEFAULT_ONBOARDING_STATE,
      dismissWelcome: () => {},
      startTour: () => {},
      setTourStep: () => {},
      stopTour: () => {},
    };
  }
  return ctx;
}
