import { createRootRoute, Outlet } from '@tanstack/react-router';
import { InstallPrompt } from '../components/InstallPrompt';
import { SettingsSheet } from '../components/SettingsSheet';
import { SettingsSheetProvider } from '../context/SettingsSheetContext';
import { AudioPlayerProvider } from '../context/AudioPlayerContext';
import { AudioPlayer } from '../components/AudioPlayer';

export const Route = createRootRoute({
  component: () => (
    <>
      <SettingsSheetProvider>
        <AudioPlayerProvider>
          <Outlet />
          <SettingsSheet />
          <InstallPrompt />
          <AudioPlayer />
        </AudioPlayerProvider>
      </SettingsSheetProvider>
    </>
  ),
});
