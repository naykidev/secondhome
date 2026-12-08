import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import { Platform } from 'react-native';

import { savePushToken } from './api';
import { isDemo } from './supabase';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

/** Ask for permission and store the Expo push token so the daily prompt can reach this phone. */
export async function registerForPush(): Promise<string | null> {
  if (isDemo || Platform.OS === 'web') return null;
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('moment', {
      name: 'Daily moment',
      importance: AndroidImportance.MAX,
    });
  }

  const { status } = await Notifications.requestPermissionsAsync();
  if (status !== 'granted') return null;

  const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
  if (!projectId) return null; // Push needs an EAS project id (run `npx eas-cli init`).

  try {
    const { data } = await Notifications.getExpoPushTokenAsync({ projectId });
    await savePushToken(data);
    return data;
  } catch {
    return null;
  }
}
