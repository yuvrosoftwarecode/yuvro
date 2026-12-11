import amazonLogo from "@/assets/logos/amazon.svg";
import flipkartLogo from "@/assets/logos/flipkart.svg";
import myntraLogo from "@/assets/logos/myntra.svg";

export interface Brand {
  id: string;
  name: string;
  kind: string;
  site: string;
  logo: string;
}

export interface Role {
  id: string;
  title: string;
  blurb: string;
  mins: number;
  price: number;
}

export interface Pack {
  n: number;
  off: number;
}

export interface CreditOption {
  id: string;
  credits: number;
  price: number;
}

export interface JobPlan {
  id: string;
  label: string;
  price: number;
}

export const AMOUNTS = [500, 1000, 2000, 5000, 10000, 15000]; // rupees, 10 Ycoins = Rs 1

export const BRANDS: Brand[] = [
  { id: "amazon", name: "Amazon", kind: "e-gift card", site: "Redeemable on Amazon.in", logo: amazonLogo },
  { id: "flipkart", name: "Flipkart", kind: "e-gift voucher", site: "Redeemable on the Flipkart app and website", logo: flipkartLogo },
  { id: "myntra", name: "Myntra", kind: "e-gift card", site: "Redeemable on the Myntra app and website", logo: myntraLogo },
];

export const ROLES: Role[] = [
  { id: "iv-py", title: "Python backend", blurb: "APIs, databases, concurrency and debugging a small service live.", mins: 30, price: 2000 },
  { id: "iv-fe", title: "React frontend", blurb: "Components, state, performance and fixing a broken UI in the editor.", mins: 30, price: 2000 },
  { id: "iv-dsa", title: "Data structures and algorithms", blurb: "Two problems with follow-ups on complexity and edge cases.", mins: 45, price: 1500 },
  { id: "iv-sd", title: "System design", blurb: "Design a service end to end and defend your trade-offs.", mins: 60, price: 3000 },
];

export const PACKS: Pack[] = [
  { n: 1, off: 0 },
  { n: 3, off: 10 },
  { n: 5, off: 15 },
];

export const packPrice = (base: number, p: Pack) => Math.round((base * p.n * (100 - p.off)) / 100);

export const CREDITS: CreditOption[] = [
  { id: "cr-100", credits: 100, price: 1500 },
  { id: "cr-300", credits: 300, price: 3900 },
  { id: "cr-1000", credits: 1000, price: 11000 },
];

export const JOB_PLANS: JobPlan[] = [
  { id: "job-1", label: "1 month", price: 5000 },
  { id: "job-3", label: "3 months", price: 12000 },
  { id: "job-6", label: "6 months", price: 20000 },
];
