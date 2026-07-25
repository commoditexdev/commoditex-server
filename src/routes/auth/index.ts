import { Router } from "express";
import xRouter              from "./x";
import telegramRouter       from "./telegram";
import meRouter             from "./me";
import registerRouter       from "./register";
import loginRouter          from "./login";
import privateKeyRouter     from "./private-key";
import changePasswordRouter from "./change-password";

const router = Router();

router.use("/x",               xRouter);
router.use("/telegram",        telegramRouter);
router.use("/me",              meRouter);
router.use("/register",        registerRouter);
router.use("/login",           loginRouter);
router.use("/private-key",     privateKeyRouter);
router.use("/change-password", changePasswordRouter);

export default router;
