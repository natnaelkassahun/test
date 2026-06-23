const express = require("express")
const router = express.Router()
const cors = require("cors")
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const otpController = require("../controllers/otpController");
// Ensure Uploads directory exists
const uploadDir = path.join(__dirname, 'Uploads');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

// Configure multer with file size limit and disk storage
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    cb(null, `${Date.now()}-${file.originalname}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 50 * 1024 * 1024 }, // 50MB limit
});



const uploadPhoto = require("../middleware/upload.js")
const {Auth,LocalVariable} = require("../middleware/auth.js")
const {register,
    login,
    getUser,
    updateUser,
    generateOTP,
    verifyOTP,
    createReseSession,
    resetPassword,
    verifyUser} = require("../controllers/userController.js")
const {
       addTicket,
       redeemedTicket,
       canceledTicket,
       getAllTickets,
       getWinTicket,
       getLast5Ticket,
       getAllSlip,
       getDraw,
       AgentRedeemedTicket
    } = require("../controllers/ticketController.js")
const {kenoTimer} = require("../controllers/kenoTimerController.js")
const {
       agentRegistration,
       agentLogin,
       getAllAgents,
       getFliteredAgents,
       verifyAgent,
       updateAgent,
       deleteAgent,
       updateAgentState,
       getShopOwnersList
      }= require("../controllers/agentController.js")
const {
    addShop,
    getAllShops,
    verifyShop,
    updateShopProfile,
    updateShopState,
    deleteShop,  
    getShopList,
    getAllShopReport,
    getAllAgentReport,
    getAllCompanyReport,
    getAllPlayersReport,
    getAllOnlineShopReport,
    getAllOnlineCompanyReport,
    playBingo,
    saveBingoSetting,
    getBingoSetting,
    addCartella,
    getBingoCartella,
    stopBingo,
    updateShopBingoSetting,
    getBingoWinTicket,
    checkBingo,
    extractFromPdf,
    updateShopOnlineState,
    getAllShopLimit
} = require("../controllers/shopController.js")
const {
    cashierRegistration,
    cashierLogin,
    verifyCasher,
    getCashier,
    getAllCashiers,
    updateCashierProfile,
    deleteCashier,
    updateCashierState,
    getCashierList,
    verifyCashierStatus,
    updateCashierPassword,
    getCashierInfo,
    getCashierListInShop,
    updateCashierOnlineState,
    updateCashierIP
    
 } = require("../controllers/cashierController.js")

 const {
    adminRegistration,
    adminLogin,
    verifyAdmin,
    getAdmin,
    getAllAdmin,
    deleteAdmin,
    updateAdminState,
    updateAdminOnlineState,
    updateAdmin,
    getCompanyList,
    getAllAgent,
    getAgentList,
    getAllSpperAgent,
    updateAdminPassword,
    updateAdminProfile,
    getAllSupperManager,
    getAllAgentManager,
    getAgentManagerList,
    resetCompanyLimit,
    resetAgentLimit,
    getThreshold,
    updateAdminRTP,
    updateAgentLimit,
    updateCompanyLimit,
    softwareLogin,
    updateShopLimit,
     agentDetails,
    extractTelebirr,
    extractCBE,
    extractCBEFromMsg
 } = require("../controllers/adminController")

 const {
    addCashierReport,
    getAllCashierReport,
    getCashierReport,
    getAllCashierLimit,
    verifyCashierLimit,
    resetCashierLimit,
    updateCashierLimit
 } = require("../controllers/cashierreportController.js")

 const {
    getDashboardData,
    getGraphData,
    getLimitData,
    FrankNet,
    CompanyNet
  } = require("../controllers/dashboardController.js")
const {
   getEventsList
 } = require("../controllers/eventController.js")
 const {
   getconfigFile,
   getJackpotNum
 } = require("../controllers/configfileController.js")

 const {
   playerRegistration,
   playerLogin,
   floatingCard,
   getLast10Cards,
   updatePlayerWithCardMatch,
   floatingWithdraw,
   getWithdrawals,
   AcceptWithdrawal,
   getReedemedPlayerTicket,
   getAnimatedPlayerTicket,
   processTicket,
   getOnlineJackpotNum,
   selectAgent,
   updateUserAccount,
   AcceptPlayerWithdrawal,
   checkWithdrawal,
   getAllPlayer,
   updatePlayerPassword,
   getSinglePlayer,
   getPlayer,
  checkTokenExpiry,
  getWalletActivity
} = require("../controllers/playerController.js")

//router.get('/', cors(), getItem)


router.post('/register', register)
//router.post('/registerMail', (registerMail))
router.post('/authenticate',verifyUser, (req,res)=>{ res.end()})
router.post('/authenticateCasher',verifyCasher, (req,res)=>{ res.end()})
router.post('/authenticateAdmin',verifyAdmin, (req,res)=>{ res.end()})
router.post('/authenticateAgent',verifyAgent, (req,res)=>{ res.end()})
router.post('/authenticateShop',verifyShop, (req,res)=>{ res.end()})
router.post('/login',login)
router.post('/addTicket',verifyCashierStatus,verifyCashierLimit,addTicket)
router.post('/agentRegistration', agentRegistration)
router.post('/agentLogin',agentLogin)
router.post('/cashierRegistration', cashierRegistration)
router.post('/cashierLogin',cashierLogin)
router.post('/addShop',addShop)
router.post('/playBingo',playBingo)
router.post('/stopBingo',stopBingo)
router.post('/checkBingo',checkBingo)
router.post('/extractFromPdf', upload.single('pdf'),extractFromPdf)





router.post('/saveBingoSetting',saveBingoSetting)
router.post('/adminRegistration', adminRegistration)
router.post('/adminLogin',adminLogin)
router.post('/addCashierReport',addCashierReport)
router.post('/verifyCashierStatus',verifyCashierStatus,(req,res)=>{ res.end()})
router.post('/softwareLogin',softwareLogin)
router.post('/addCartella',addCartella)


router.post('/playerRegistration', playerRegistration)
router.post('/playerLogin',playerLogin)
router.post('/floatingCard',floatingCard)
router.post('/floatingWithdraw',floatingWithdraw)
router.put('/getWithdrawals',getWithdrawals)
router.put('/AcceptWithdrawal',AcceptWithdrawal)
router.put('/getReedemedPlayerTicket',getReedemedPlayerTicket)
router.put('/getAnimatedPlayerTicket',getAnimatedPlayerTicket)
router.get('/getLast10Cards',getLast10Cards)
router.post('/updatePlayerWithCardMatch',updatePlayerWithCardMatch)
router.post('/processTicket',processTicket)
router.get('/getOnlineJackpotNum', getOnlineJackpotNum)
router.get('/getAllPlayersReport', getAllPlayersReport)
router.post('/selectAgent', selectAgent)
router.get('/getDraw', getDraw)
router.get('/updateUserAccount',updateUserAccount)
router.get('/AcceptPlayerWithdrawal',AcceptPlayerWithdrawal)
router.get('/checkWithdrawal',checkWithdrawal)
router.get('/getWalletActivity',getWalletActivity)
router.get('/getAllPlayer',getAllPlayer)
router.get('/getAllOnlineShopReport',getAllOnlineShopReport)
router.get('/updatePlayerPassword', updatePlayerPassword)
router.get('/FrankNet', FrankNet)
router.get('/CompanyNet', CompanyNet)
router.get('/getSinglePlayer',getSinglePlayer)
router.get('/getAllOnlineCompanyReport', getAllOnlineCompanyReport)
router.get('/getBingoSetting', getBingoSetting)
router.get('/getBingoCartella', getBingoCartella)
router.get('/getPlayer', getPlayer)
router.get('/checkTokenExpiry', checkTokenExpiry)


router.get('/user/:username', getUser)
router.get('/generateOTP',verifyUser, LocalVariable, generateOTP)
router.get('/verifyOTP',verifyUser, verifyOTP)
router.get('/createReseSession', createReseSession)
router.get('/kenoTimer',kenoTimer)
router.get('/cashier/:username', getCashier)
router.get('/admin/:username', getAdmin)
router.get('/getAllAgent', getAllAgent)
router.get('/getFliteredAgents', getFliteredAgents)
router.get('/getAllShops', getAllShops)
router.get('/getAllCashiers', getAllCashiers)
router.get('/getAllCashierReport', getAllCashierReport)
router.get('/getCashierReport', getCashierReport)
router.get('/getAllCashierLimit', getAllCashierLimit)
router.get('/getAllShopLimit', getAllShopLimit)

router.get('/getShopOwnersList', getShopOwnersList)
router.get('/getShopList', getShopList)
router.get('/getCashierListInShop', getCashierListInShop)
router.get('/getAllTickets', getAllTickets)
router.get('/getAllSlip', getAllSlip)
router.get('/getWinTicket', getWinTicket)
router.get('/getBingoWinTicket', getBingoWinTicket)

router.get('/getCashierList', getCashierList)
router.get('/getAllShopReport', getAllShopReport)
router.get('/getDashboardData', getDashboardData)
router.get('/getLimitData', getLimitData)

router.get('/getGraphData', getGraphData)
router.get('/getLast5Ticket', getLast5Ticket)
router.get('/getEventsList', getEventsList)
router.get('/getconfigFile', getconfigFile)
router.get('/getJackpotNum', getJackpotNum)
router.get('/resetCashierLimit',resetCashierLimit)
router.get('/getAllAdmin',getAllAdmin)
router.get('/getCompanyList', getCompanyList)
router.get('/getAgentList', getAgentList)
router.get('/getAllCompanyReport', getAllCompanyReport)
router.get('/getAllAgentReport', getAllAgentReport)
router.get('/getAllSpperAgent', getAllSpperAgent)
router.get('/updateAdminPassword', updateAdminPassword)
router.get('/updateAdminProfile', updateAdminProfile)
router.get('/updateCashierPassword', updateCashierPassword)
router.get('/getAllSupperManager', getAllSupperManager)
router.get('/getAllAgentManager',getAllAgentManager)
router.get('/getAgentManagerList',getAgentManagerList)
router.get('/resetCompanyLimit',resetCompanyLimit)
router.get('/resetAgentLimit',resetAgentLimit)
router.get('/getThreshold',getThreshold)
router.get('/getCashierInfo',getCashierInfo)
router.get('/AgentRedeemedTicket',AgentRedeemedTicket)
router.get('/updateShopLimit',updateShopLimit)
router.get('/updateAgentLimit',updateAgentLimit)
router.get('/updateCompanyLimit',updateCompanyLimit)
router.get('/updateCashierLimit',updateCashierLimit)
router.get('/agentDetails/:username',agentDetails)
router.post('/extractTelebirr',extractTelebirr)
router.post('/extractCBE',extractCBE)
router.post('/extractCBEFromMsg',extractCBEFromMsg)



router.put('/updateuser',Auth, updateUser)
router.put('/resetPassword',verifyUser, resetPassword)
router.put('/redeemedTicket',redeemedTicket)
//router.put('/redeemedBingoTicket',redeemedBingoTicket)

router.put('/canceledTicket',canceledTicket)
router.put('/updateAgent',updateAgent)
router.put('/deleteAgent',deleteAgent)
router.post('/updateAgentState',updateAgentState)
router.get('/updateShopProfile',updateShopProfile)
router.post('/updateShopBingoSetting',updateShopBingoSetting)

router.get('/updateShopState',updateShopState)
router.get('/updateShopOnlineState',updateShopOnlineState)

router.put('/deleteShop',deleteShop)
router.get('/updateCashierProfile',updateCashierProfile)
router.put('/deleteCashier',deleteCashier)
router.get('/updateCashierState',updateCashierState)
router.get('/updateCashierIP',updateCashierIP)

router.get('/updateCashierOnlineState',updateCashierOnlineState)

router.put('/deleteAdmin',deleteAdmin)
router.get('/updateAdminState',updateAdminState)
router.get('/updateAdminOnlineState',updateAdminOnlineState)

router.put('/updateAdmin',updateAdmin)
router.get('/updateAdminRTP',updateAdminRTP)




router.post("/sendOtp", otpController.sendOtp);
router.post("/verifyOtp", otpController.verifyOtp);

module.exports = router