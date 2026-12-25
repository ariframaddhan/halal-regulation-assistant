import Image from "next/image";
import Chat from "@/components/Chat";

export default function Home() {
  return (
    <Chat>
      {/* Official logo from Keputusan BPJPH 145/2022, which allows white on dark backgrounds. */}
      <Image
        src="/logo-halal.png"
        alt="Halal Indonesia"
        width={265}
        height={500}
        sizes="68px"
        className="mx-auto mb-6 h-32 w-auto dark:hidden"
      />
      <Image
        src="/logo-halal-putih.png"
        alt="Halal Indonesia"
        width={265}
        height={500}
        sizes="68px"
        className="mx-auto mb-6 hidden h-32 w-auto dark:block"
      />
      <h1 className="text-center text-3xl font-bold">Halal Regulation Assistant</h1>
      <p className="mt-2 text-center text-zinc-600 dark:text-zinc-400">
        Cari ketentuan sertifikasi halal lengkap dengan sumber dan halamannya.
      </p>
    </Chat>
  );
}