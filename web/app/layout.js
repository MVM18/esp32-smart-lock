import './globals.css';

export const metadata = {
  title: 'Latch | Smart lock control',
  description: 'A simple control room for your ESP32 smart lock.',
};

export default function RootLayout({ children }) {
  return <html lang="en"><body>{children}</body></html>;
}
