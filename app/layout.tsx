export const metadata = {
  title: 'Maze Rush',
  description: 'Real-time multiplayer maze race party game',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
