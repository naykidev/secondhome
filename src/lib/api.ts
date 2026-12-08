// Picks the real Supabase backend when keys are set, otherwise the built-in demo family.
import * as demo from './api.demo';
import * as real from './api.supabase';
import { isDemo } from './supabase';

export type { CircleWithMembers } from './api.supabase';

const impl = isDemo ? demo : real;

export const getMyProfile = impl.getMyProfile;
export const saveProfile = impl.saveProfile;
export const savePushToken = impl.savePushToken;
export const getMyCircles = impl.getMyCircles;
export const createCircle = impl.createCircle;
export const joinCircle = impl.joinCircle;
export const createInvite = impl.createInvite;
export const respondToRequest = impl.respondToRequest;
export const deleteAccount = impl.deleteAccount;
export const leaveCircle = impl.leaveCircle;
export const getLatestMoment = impl.getLatestMoment;
export const getFeed = impl.getFeed;
export const postMoment = impl.postMoment;
export const setReaction = impl.setReaction;
export const getStreak = impl.getStreak;
export const resetDemo = demo.resetDemo;
export const DEMO_PHOTOS = demo.DEMO_PHOTOS;
