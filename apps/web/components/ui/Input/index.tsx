import { forwardRef, type InputHTMLAttributes } from "react";
import { fieldProps, type FieldState } from "../field";

interface InputProps extends InputHTMLAttributes<HTMLInputElement>, FieldState {
  variant?: "default" | "compact";
}

export const Input = forwardRef<HTMLInputElement, InputProps>(
  ({ error, errorId, variant, className, ...props }, ref) => (
    <input ref={ref} {...fieldProps({ error, errorId, variant, className })} {...props} />
  ),
);

Input.displayName = "Input";
