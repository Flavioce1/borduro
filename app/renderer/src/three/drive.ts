/** Millimetres and radians. Positive crank travel is clockwise on the drive side. */
export const PITCH = 12.7;
export const OUTER = 50;
export const CASSETTE = [32, 28, 25, 22, 20, 18, 16, 14, 13, 12, 11];
export const ENGAGED = 5;
export const GUIDE = 11;
export const TENSION = 13;
const TURN = 2 * Math.PI;

export const pitchRadius = (teeth: number) => PITCH * teeth / TURN;
export const chainTravel = (angle: number) => angle * pitchRadius(OUTER);
export const gearRotation = (angle: number, teeth: number) => -angle * OUTER / teeth;

// Counter-rotate in the crank's local space. The heavier rear binding hangs low.
export const pedalRotation = (angle: number, side: number) => angle + 0.18 + side * 0.055 * Math.sin(angle);
