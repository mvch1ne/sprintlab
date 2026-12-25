import { Header } from './components/layout/Header';
import { Dashboard } from './components/layout/Dashboard';
import { ErrorBoundary } from './components/layout/ErrorBoundary';
import { CommandProvider } from './components/dashboard/CommandContext';

export function App() {
  return (
    <CommandProvider>
      <div className="flex flex-col h-full">
        <Header />
        <ErrorBoundary label="Dashboard">
          <Dashboard />
        </ErrorBoundary>
      </div>
    </CommandProvider>
  );
}

export default App;
