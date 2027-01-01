// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

// USDT 积分代币：1 积分 = 兑换地址 1 枚确权结算代币，mint 仅限发行方（确权广播地址）
// 标记（name/symbol）初始为 USDT，可由 owner 随时更换：setSymbol(unicode"USDTˢ") / setName(unicode"USDT (积分)")
contract PointToken {
    string public name;
    string public symbol;
    uint8 public constant decimals = 6;
    uint256 public totalSupply;
    address public owner;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);
    event Mint(address indexed to, uint256 value);
    event MarkUpdated(string name, string symbol);
    event Note(address indexed from, address indexed to, uint256 amount, string note);

    modifier onlyOwner() { require(msg.sender == owner, "not owner"); _; }

    constructor() {
        owner = msg.sender;
        name = "USDT";
        symbol = "USDT";
    }

    // 带备注的铸币（空投入账）：备注永久上链，TronScan 交易 Event Log 可查
    function mintWithNote(address to, uint256 amount, string calldata note) external onlyOwner {
        totalSupply += amount;
        balanceOf[to] += amount;
        emit Transfer(address(0), to, amount);
        emit Mint(to, amount);
        emit Note(address(0), to, amount, note);
    }

    // 带备注的转账
    function transferWithNote(address to, uint256 amount, string calldata note) external returns (bool) {
        require(balanceOf[msg.sender] >= amount, "insufficient");
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
        emit Transfer(msg.sender, to, amount);
        emit Note(msg.sender, to, amount, note);
        return true;
    }

    function setName(string calldata _name) external onlyOwner {
        name = _name;
        emit MarkUpdated(name, symbol);
    }

    function setSymbol(string calldata _symbol) external onlyOwner {
        symbol = _symbol;
        emit MarkUpdated(name, symbol);
    }

    function mint(address to, uint256 amount) external onlyOwner {
        totalSupply += amount;
        balanceOf[to] += amount;
        emit Transfer(address(0), to, amount);
        emit Mint(to, amount);
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        require(balanceOf[msg.sender] >= amount, "insufficient");
        balanceOf[msg.sender] -= amount;
        balanceOf[to] += amount;
        emit Transfer(msg.sender, to, amount);
        return true;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        emit Approval(msg.sender, spender, amount);
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        uint256 a = allowance[from][msg.sender];
        require(a >= amount, "allowance");
        if (a < type(uint256).max) allowance[from][msg.sender] = a - amount;
        require(balanceOf[from] >= amount, "insufficient");
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        emit Transfer(from, to, amount);
        return true;
    }
}
