const kenoTimer = async (req, res, next) => {
    try {
        return res.status(200).send({
            msg: "Login seccessful...",
            kenotimer: global.FRemainTime,
            jackpottimer: global.SRemainTime,
            second: global.Second ,
            minute: global.Minute,
            Jsecond: global.JSecond ,
            Jminute: global.JMinute,
            gameTime : global.GameTime,
            jackpotTime : global.Jduration
        });
    } catch (error) {
        return res.status(500).send({
            error: "Enable to fetch time"
        })
    }
}

module.exports = {
    kenoTimer
}