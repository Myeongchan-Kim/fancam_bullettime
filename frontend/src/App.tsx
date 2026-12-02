import { BrowserRouter as Router, Routes, Route, Link, useLocation } from 'react-router-dom';
import { useEffect } from 'react';
import HomePage from './pages/HomePage';
import VideoDetailPage from './pages/VideoDetailPage';
import AboutPage from './pages/AboutPage';
import AdminDashboardPage from './pages/AdminDashboardPage';
import PresentationPage from './pages/PresentationPage';
import SyncVisualizerPage from './pages/SyncVisualizerPage';
import { Candy, LayoutDashboard } from 'lucide-react';
import { API_BASE_URL } from './constants';
import { GlobalAudioProvider } from './context/AudioContext';
import { AuthProvider, useAuth } from './context/AuthContext';
import { GlobalAudioButton } from './components/GlobalAudioButton';
import { FeedbackWidget } from './components/FeedbackWidget';

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

function MainContent() {
  const { pathname } = useLocation();
  const isVideoDetail = pathname.startsWith('/video/');

  return (
    <main
      className={`flex-grow w-full ${
        isVideoDetail
          ? 'px-0 sm:px-4 lg:px-6 py-0 sm:py-6'
          : 'px-4 sm:px-6 lg:px-8 py-8'
      }`}
    >
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/video/:id" element={<VideoDetailPage />} />
        <Route path="/about" element={<AboutPage />} />
        <Route path="/admin" element={<AdminDashboardPage />} />
        <Route path="/presentation" element={<PresentationPage />} />
        <Route path="/sync-tree" element={<SyncVisualizerPage />} />
      </Routes>
    </main>
  );
}

function AppShell() {
  const { adminKey } = useAuth();

  return (
    <GlobalAudioProvider>
      <Router>
        <ScrollToTop />
        <div className="min-h-screen flex flex-col">
          {/* Navigation Header */}
          <nav className="z-50 bg-slate-900/80 backdrop-blur-md border-b border-slate-700">
            <div className="w-full px-4 sm:px-6 lg:px-8">
              <div className="flex items-center justify-between h-16">
                <Link to="/" className="flex items-center space-x-2">
                  <Candy className="h-8 w-8 text-twice-magenta" />
                  <div className="flex flex-col">
                    <span className="text-base sm:text-2xl font-black uppercase tracking-tighter italic twice-text-gradient leading-tight">
                      <span className="sm:hidden">360° FANCAM ARCHIVE</span>
                      <span className="hidden sm:inline">K-POP 360° Bullet-Time Fancam Archive</span>
                    </span>
                    {import.meta.env.DEV && (
                      <span className="text-[9px] font-bold text-gray-500 uppercase tracking-widest leading-none ml-1 hidden sm:block">
                        Dev Mode • API: {API_BASE_URL.replace('http://', '').replace('https://', '')}
                      </span>
                    )}
                  </div>
                </Link>
                <div className="flex items-center space-x-3">
                  <GlobalAudioButton />
                  <Link to="/" className="text-gray-300 hover:text-white px-3 py-2 text-sm font-medium">Home</Link>
                  <Link to="/about" className="text-gray-300 hover:text-white px-3 py-2 text-sm font-medium">About</Link>
                  {adminKey && (
                    <Link to="/admin" className="bg-slate-800 text-twice-apricot hover:bg-slate-700 px-4 py-2 rounded-xl text-xs font-black uppercase tracking-widest flex items-center gap-2 transition-all border border-twice-apricot/20">
                      <LayoutDashboard className="h-4 w-4" /> Dashboard
                    </Link>
                  )}
                </div>
              </div>
            </div>
          </nav>

          {/* Main Content */}
          <MainContent />

        {/* Footer */}
        <footer className="bg-slate-900 border-t border-slate-700 py-12">
          <div className="max-w-7xl mx-auto px-4 text-center">
            <div className="flex justify-center space-x-6 mb-4">
              <Link to="/" className="text-gray-400 hover:text-white transition-colors">Home</Link>
              <Link to="/about" className="text-gray-400 hover:text-white transition-colors">About</Link>
              <a href="https://github.com/Myeongchan-Kim/fancam_bullettime" target="_blank" rel="noopener noreferrer" className="text-gray-400 hover:text-white transition-colors">GitHub</a>
              <a href="https://www.youtube.com/channel/UCZsY0AUdS8yhLCKtCbzB3Cg" target="_blank" rel="noopener noreferrer" className="text-gray-400 hover:text-white transition-colors">YouTube</a>
            </div>
            <p className="text-gray-500 text-sm">
              © 2026 K-POP 360° Bullet-Time Fancam Archive - All stage videos are property of their respective creators.
            </p>
          </div>
        </footer>
      </div>
      <FeedbackWidget />
    </Router>
  </GlobalAudioProvider>
  );
}

function App() {
  return (
    <AuthProvider>
      <AppShell />
    </AuthProvider>
  );
}

export default App;
