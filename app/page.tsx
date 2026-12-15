import Chat from "@/components/Chat";

export default function Home() {
  return (
    <main className="mx-auto max-w-3xl px-4 py-10">
      <h1 className="text-3xl font-bold">Asisten Regulasi Halal</h1>
      <p className="mt-2 text-zinc-600 dark:text-zinc-400">
        Cari ketentuan sertifikasi halal dari dokumen peraturan yang dipublikasikan,
        lengkap dengan sumber dan halamannya.
      </p>

      <div
        role="note"
        className="mt-6 rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-200"
      >
        Alat ini memberikan informasi umum berdasarkan dokumen yang dipublikasikan dan
        bukan panduan resmi BPJPH. Selalu pastikan ke dokumen resmi sebelum mengambil
        keputusan.
      </div>

      <Chat />
    </main>
  );
}