import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: '*.supabase.co',
      },
    ],
  },
  async redirects() {
    return [
      // La sala de espera se llamaba «walkins» (cola de DomiCita). Enlaces guardados.
      { source: '/dashboard/walkins', destination: '/dashboard/sala-de-espera', permanent: true },
      { source: '/dashboard/walkins/pantalla', destination: '/dashboard/sala-de-espera/pantalla', permanent: true },
    ];
  },
};

export default nextConfig;
