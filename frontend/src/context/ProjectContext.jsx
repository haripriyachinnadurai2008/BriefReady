import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api } from '../services/api';
import { useAuth } from './AuthContext';

const ProjectContext = createContext({
  projects: [],
  currentProject: null,
  currentProjectId: null,
  loadingProjects: false,
  refreshProjects: async () => [],
  selectProject: () => {},
  setCurrentProject: () => {},
  setActiveProjectId: () => {},
});

export function ProjectProvider({ children }) {
  const { token, hasProvider } = useAuth();
  const [projects, setProjects] = useState([]);
  const [currentProject, setCurrentProjectState] = useState(null);
  const [currentProjectId, setCurrentProjectIdState] = useState(() => {
    try {
      return localStorage.getItem('briefready_current_project_id') || null;
    } catch {
      return null;
    }
  });
  const [loadingProjects, setLoadingProjects] = useState(false);

  const setActiveProjectId = useCallback((id) => {
    const clean = id || null;
    setCurrentProjectIdState(clean);
    try {
      if (clean) localStorage.setItem('briefready_current_project_id', clean);
      else localStorage.removeItem('briefready_current_project_id');
    } catch {}
  }, []);

  const refreshProjects = useCallback(async () => {
    if (hasProvider && !token) {
      setProjects([]);
      setCurrentProjectState(null);
      setActiveProjectId(null);
      return [];
    }
    setLoadingProjects(true);
    try {
      const list = await api.listProjects();
      const safeList = Array.isArray(list) ? list : [];
      setProjects(safeList);

      // Auto-clear invalid stored project id or auto-select first seeded project if none stored
      setCurrentProjectIdState((prev) => {
        if (prev && safeList.some((p) => p.id === prev)) return prev;
        const nextId = safeList[0]?.id || null;
        try {
          if (nextId) localStorage.setItem('briefready_current_project_id', nextId);
          else localStorage.removeItem('briefready_current_project_id');
        } catch {}
        return nextId;
      });
      return safeList;
    } catch {
      return [];
    } finally {
      setLoadingProjects(false);
    }
  }, [hasProvider, token, setActiveProjectId]);

  useEffect(() => {
    refreshProjects();
  }, [refreshProjects]);

  useEffect(() => {
    if (hasProvider && !token) {
      setCurrentProjectState(null);
      return;
    }
    if (!currentProjectId) {
      setCurrentProjectState(null);
      return;
    }
    if (currentProject?.id === currentProjectId) return;
    let active = true;
    api
      .getProject(currentProjectId)
      .then((proj) => {
        if (active && proj?.id) {
          setCurrentProjectState(proj);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [currentProjectId, currentProject?.id]);

  const setCurrentProject = useCallback(
    (proj) => {
      if (!proj?.id) return;
      setCurrentProjectState(proj);
      setActiveProjectId(proj.id);
    },
    [setActiveProjectId]
  );

  const value = useMemo(
    () => ({
      projects,
      currentProject,
      currentProjectId,
      loadingProjects,
      refreshProjects,
      selectProject: setActiveProjectId,
      setCurrentProject,
      setActiveProjectId,
    }),
    [
      projects,
      currentProject,
      currentProjectId,
      loadingProjects,
      refreshProjects,
      setActiveProjectId,
      setCurrentProject,
    ]
  );

  return <ProjectContext.Provider value={value}>{children}</ProjectContext.Provider>;
}

export function useProject() {
  return useContext(ProjectContext);
}
