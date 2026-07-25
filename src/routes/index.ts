import { Router, type IRouter } from "express";
import healthRouter from "./health";
import anthropicRouter from "./anthropic/index";
import stocksRouter from "./stocks/index";
import cryptoRouter from "./crypto/index";
import logosRouter from "./logos/index";
import authRouter from "./auth/index";
import txRouter from "./tx/index";
import hlRouter from "./hl/index";
import tokenlistRouter from "./tokenlist/index";
import explorerRouter from "./explorer/index";
import chainRouter from "./chain/index";

const router: IRouter = Router();

router.use(healthRouter);
router.use("/anthropic", anthropicRouter);
router.use("/stocks", stocksRouter);
router.use("/crypto", cryptoRouter);
router.use("/logos", logosRouter);
router.use("/auth", authRouter);
router.use("/tx", txRouter);
router.use("/hl", hlRouter);
router.use("/tokenlist", tokenlistRouter);
router.use("/explorer", explorerRouter);
router.use("/chain", chainRouter);

export default router;
