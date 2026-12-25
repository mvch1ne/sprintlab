import {
  createContext,
  useContext,
  useCallback,
  useMemo,
  useRef,
  useState,
} from 'react';

export type StatusSegment = {
  id: string;
  label: string;
  value: string;
  accent?: 'default' | 'sky' | 'emerald' | 'amber' | 'red';
  pulse?: boolean;
};

interface StatusActionsValue {
  set: (
    id: string,
    label: string,
    value: string,
    opts?: Pick<StatusSegment, 'accent' | 'pulse'>,
  ) => void;
  clear: (id: string) => void;
}

const StatusStateContext = createContext<StatusSegment[]>([]);
const StatusActionsContext = createContext<StatusActionsValue>({
  set: () => {},
  clear: () => {},
});

export const StatusProvider = ({ children }: { children: React.ReactNode }) => {
  const [segments, setSegments] = useState<StatusSegment[]>([]);
  const orderRef = useRef<string[]>([]); // preserve insertion order

  const set = useCallback(
    (
      id: string,
      label: string,
      value: string,
      opts?: Pick<StatusSegment, 'accent' | 'pulse'>,
    ) => {
      if (!orderRef.current.includes(id)) orderRef.current.push(id);
      const order = orderRef.current;
      setSegments((prev) => {
        const next = prev.filter((s) => s.id !== id);
        next.push({ id, label, value, ...opts });
        return next.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
      });
    },
    [],
  );

  const clear = useCallback((id: string) => {
    orderRef.current = orderRef.current.filter((x) => x !== id);
    setSegments((prev) => prev.filter((s) => s.id !== id));
  }, []);

  const actions = useMemo(() => ({ set, clear }), [set, clear]);

  return (
    <StatusActionsContext.Provider value={actions}>
      <StatusStateContext.Provider value={segments}>
        {children}
      </StatusStateContext.Provider>
    </StatusActionsContext.Provider>
  );
};

/** Subscribe to status segments (re-renders on every status update — StatusBar only). */
export const useStatus = () => {
  const segments = useContext(StatusStateContext);
  const actions = useContext(StatusActionsContext);
  return { segments, ...actions };
};

/** Stable status writers — never re-renders callers when status segments update. */
export const useStatusActions = () => useContext(StatusActionsContext);
