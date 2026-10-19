import React from 'react';

export default function NXLogo({ title, className = "", size = "md" }: { title?: string, className?: string, size?: "sm" | "md" | "lg" }) {
  const textSizes = {
    sm: "text-lg font-semibold",
    md: "text-xl font-bold",
    lg: "text-2xl font-bold"
  };

  const titleSizeClasses = {
    sm: "text-xs",
    md: "text-xs",
    lg: "text-sm"
  };

  return (
    <div className={`flex items-center gap-2 group ${className}`}>
      <div className="flex items-baseline gap-2">
        <span className={`tracking-tight text-nx-ink ${textSizes[size]}`}>
          NX
        </span>
        {title && (
          <span className={`tracking-normal text-nx-muted font-normal ${titleSizeClasses[size]}`}>
            {title}
          </span>
        )}
      </div>
    </div>
  );
}
