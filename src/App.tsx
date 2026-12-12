import React from 'react';
import { NavigationProvider, useNavigation } from './context/NavigationContext';
import { ThemeProvider, useTheme } from './context/ThemeContext';
import { Navbar } from './components/Navbar';
import { Footer } from './components/Footer';
import { HomePage } from './pages/HomePage';
import { LandingPage } from './pages/LandingPage';
import { SearchResultsPage } from './pages/SearchResultsPage';
import { AnimeDetailPage } from './pages/AnimeDetailPage';
import { WatchPage } from './pages/WatchPage';
import { BookmarksPage } from './pages/BookmarksPage';

const AppContent: React.FC = () => {
  const { route } = useNavigation();
  const { isLightMode } = useTheme();

  if (route.name === 'landing') {
    return <LandingPage />;
  }

  return (
    <div
      className={`flex flex-col min-h-screen w-full overflow-x-hidden transition-colors duration-200 ${
        isLightMode ? 'bg-white text-zinc-950' : 'bg-black text-zinc-100'
      }`}
    >
      <Navbar />

      <main className="flex-1 w-full">
        {route.name === 'home' && <HomePage />}
        {route.name === 'search' && <SearchResultsPage />}
        {route.name === 'anime' && <AnimeDetailPage seriesId={route.params.id} />}
        {route.name === 'watch' && (
          <WatchPage seriesId={route.params.id} episodeNumber={route.params.ep} />
        )}
        {route.name === 'bookmarks' && <BookmarksPage />}
      </main>

      <Footer />
    </div>
  );
};

export default function App() {
  return (
    <ThemeProvider>
      <NavigationProvider>
        <AppContent />
      </NavigationProvider>
    </ThemeProvider>
  );
}
