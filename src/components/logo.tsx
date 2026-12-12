import { cn } from "@/lib/utils";

/** Monolith N: 24x24 geometric square carved by two opposite right-triangle voids (6.2u uniform weight). */
export const NOVA_MARK_PATH =
    "M4 5.5C4 4.67157 4.67157 4 5.5 4H11.4L21.8 18.8V4H26.5C27.3284 4 28 4.67157 28 5.5V26.5C28 27.3284 27.3284 28 26.5 28H20.6L10.2 13.2V28H5.5C4.67157 28 4 27.3284 4 26.5V5.5Z";

interface LogoProps {
    size?: number;
    showText?: boolean;
    className?: string;
    /** Kept for existing callers. */
    hover?: boolean;
    withContainer?: boolean;
    containerClassName?: string;
    /** Pulses gently while Nova is working. */
    pulse?: boolean;
    /** White mark and wordmark, for use on the nova gradient. */
    inverted?: boolean;
}

const Mark = ({ size, pulse, inverted }: { size: number; pulse?: boolean; inverted?: boolean }) => (
    <svg
        width={size}
        height={size}
        viewBox="0 0 32 32"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className={cn(
            "shrink-0",
            inverted ? "text-white" : "text-foreground",
            pulse && "animate-pulse",
        )}
    >
        <path d={NOVA_MARK_PATH} fill="currentColor" />
    </svg>
);

export const Logo = ({
    size = 24,
    showText = false,
    className,
    withContainer = false,
    containerClassName,
    pulse = false,
    inverted = false,
}: LogoProps) => {
    const mark = withContainer ? (
        <span className={cn("flex items-center justify-center", containerClassName)}>
            <Mark size={size} pulse={pulse} inverted={inverted} />
        </span>
    ) : (
        <Mark size={size} pulse={pulse} inverted={inverted} />
    );

    return (
        <span className={cn("flex items-center gap-2", className)}>
            {mark}
            {showText ? (
                <span
                    className={cn(
                        "font-bold tracking-[-0.03em]",
                        inverted ? "text-white" : "text-foreground",
                        size >= 24 ? "text-xl" : "text-base",
                    )}
                >
                    nova
                </span>
            ) : (
                <span className="sr-only">Nova</span>
            )}
        </span>
    );
};
