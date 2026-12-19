import './globals.css';

export const metadata = {
  title: 'Credora',
  description:
    'India-first credit health platform — understand your credit profile, find issues, act with clear guidance.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
