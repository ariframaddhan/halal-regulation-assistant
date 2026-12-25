import Chat from "@/components/Chat";

export default function Home() {
  return (
    <main className="m-auto w-full max-w-3xl px-4 py-10">
      <h1 className="text-center text-3xl font-bold">Asisten Regulasi Halal</h1>
      <p className="mt-2 text-center text-zinc-600 dark:text-zinc-400">
        Cari ketentuan sertifikasi halal lengkap dengan sumber dan halamannya.
      </p>
      <Chat />
    </main>
  );
}