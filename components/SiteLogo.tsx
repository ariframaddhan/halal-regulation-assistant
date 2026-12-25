import Image from "next/image";
import Link from "next/link";

/** The logo and site name, linking to the main page. */
export default function SiteLogo({ onClick }: { onClick?: () => void }) {
  return (
    <Link
      href="/"
      onClick={onClick}
      className="flex items-center gap-3 rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
    >
      {/* Purple on light backgrounds, white on dark ones. The site name follows, so no alt text. */}
      <Image
        src="/logo-halal.png"
        alt=""
        width={265}
        height={500}
        sizes="30px"
        className="h-14 w-auto dark:hidden"
      />
      <Image
        src="/logo-halal-putih.png"
        alt=""
        width={265}
        height={500}
        sizes="30px"
        className="hidden h-14 w-auto dark:block"
      />
      <span className="max-w-36 leading-tight font-semibold">Halal Regulation Assistant</span>
    </Link>
  );
}
