import './globals.css';

export const metadata = {
  title: 'Smart Garage | Remote control',
  description: 'Control the entrance gate, lights, and proximity alarm.',
};

export default function RootLayout({ children }) {
  return <html lang="en"><body>{children}</body></html>;
}
