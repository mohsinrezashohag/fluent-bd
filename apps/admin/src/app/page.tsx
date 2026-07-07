import { redirect } from 'next/navigation';

/** The app root sends users to the guarded dashboard; the gate bounces unauthenticated users to /login. */
export default function Home(): never {
  redirect('/dashboard');
}
