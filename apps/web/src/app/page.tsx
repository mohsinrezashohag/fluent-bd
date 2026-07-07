import { redirect } from 'next/navigation';

/** The app root sends learners to the discovery / "practice now" screen (the gate handles auth). */
export default function Home() {
  redirect('/practice');
}
