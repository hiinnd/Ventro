// Apply to newly chosen passwords only; existing credentials remain valid at login.
export const newPasswordPattern = /^(?=.*\p{L})(?=.*\p{Nd})(?=.*[\p{P}\p{S}])[^\s\p{C}]{8,12}$/u;
export const isValidNewPassword = (value: string) => newPasswordPattern.test(value);
