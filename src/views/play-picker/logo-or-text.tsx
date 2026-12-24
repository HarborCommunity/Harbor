import { TitleLogo } from "@/components/title-logo";
import { useState } from "react";

export function LogoOrText({
  logo,
  fallbackText,
  imgClass,
  textClass,
  onDark,
}: {
  logo: string | null;
  fallbackText: string;
  imgClass: string;
  textClass: string;
  onDark?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  if (!logo || failed) {
    return <p className={textClass}>{fallbackText}</p>;
  }
  return (
    <TitleLogo
      src={logo}
      alt={fallbackText}
      onError={() => setFailed(true)}
      className={imgClass}
      onDark={onDark}
    />
  );
}
